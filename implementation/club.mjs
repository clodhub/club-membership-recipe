import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import { openRecords } from "./components/records/server/index.ts";

const settings = JSON.parse(await readFile(new URL("./club.json", import.meta.url), "utf8"));
const port = Number(process.env.PORT || 8080);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("PORT must be between 1024 and 65535");
if (!["demo", "live"].includes(settings.mode)) throw new Error("Choose demo or live mode");
const token = process.env[settings.adminTokenEnv] || "";
if (settings.mode === "live" && (token.length < 24 || /example|placeholder|lorem/i.test(settings.clubName))) {
  throw new Error("Live mode needs a real club name and an access token of at least 24 characters");
}
const records = await openRecords({ directory: fileURLToPath(new URL("./data", import.meta.url)) });
const members = records.collection("members");
const events = records.collection("events");
const registrations = records.collection("registrations");
const metadata = records.collection("metadata");
await registrations.createIndexes([{ key: { eventId: 1, memberId: 1 }, unique: true }]);
if (settings.mode === "demo" && !await metadata.findOne({ _id: "sample-seeded" })) {
  if (!await members.countDocuments() && !await events.countDocuments()) {
    await members.insertOne({ _id: randomUUID(), name: "Example Member", email: "member@example.invalid", active: true, example: true });
    await events.insertOne({ _id: randomUUID(), title: "Example welcome evening", startsAt: "2030-06-01T18:00:00.000Z", capacity: 20, example: true });
  }
  await metadata.insertOne({ _id: "sample-seeded", at: new Date().toISOString() });
}
if (settings.mode === "live" && (await members.countDocuments({ example: true }) || await events.countDocuments({ example: true }))) {
  throw new Error("Remove example members and events before using live mode");
}
const allowedHosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);
const origins = new Set([...allowedHosts].map(host => `http://${host}`));
const text = (value, limit) => {
  if (typeof value !== "string" || !value.trim() || value.length > limit) throw Object.assign(new Error("Invalid text"), { status: 400 });
  return value.trim();
};
const id = value => text(value, 80);
const failure = (message, status = 400) => Object.assign(new Error(message), { status });
let writes = Promise.resolve();

async function body(request) {
  if (!request.headers["content-type"]?.startsWith("application/json")) throw failure("Use a JSON request");
  let bytes = 0;
  const chunks = [];
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > 32768) throw failure("Request too large", 413);
    chunks.push(chunk);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw failure("Invalid JSON"); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw failure("Expected an object");
  return value;
}

async function change(path, value) {
  if (path === "/api/members") {
    const name = text(value.name, 120);
    const email = typeof value.email === "string" ? value.email.trim() : "";
    if (email.length > 200 || email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw failure("Invalid email address");
    return members.insertOne({ _id: randomUUID(), name, email, active: true, example: false });
  }
  if (path === "/api/events") {
    const title = text(value.title, 160);
    const date = new Date(value.startsAt);
    if (!Number.isFinite(date.getTime()) || !Number.isInteger(value.capacity) || value.capacity < 1 || value.capacity > 5000) {
      throw failure("Supply a date and a capacity between 1 and 5000");
    }
    return events.insertOne({ _id: randomUUID(), title, startsAt: date.toISOString(), capacity: value.capacity, example: false });
  }
  if (path === "/api/register") {
    const memberId = id(value.memberId), eventId = id(value.eventId);
    const member = await members.findOne({ _id: memberId }), event = await events.findOne({ _id: eventId });
    if (!member?.active || !event) throw failure("Choose an active member and an event");
    if (await registrations.findOne({ memberId, eventId })) throw failure("That member is already registered", 409);
    if (await registrations.countDocuments({ eventId }) >= event.capacity) throw failure("The event is full", 409);
    return registrations.insertOne({ _id: randomUUID(), memberId, eventId, attended: false });
  }
  if (path === "/api/attendance") {
    if (typeof value.attended !== "boolean") throw failure("Attendance must be true or false");
    return registrations.updateOne({ _id: id(value.id) }, { $set: { attended: value.attended } });
  }
  if (path === "/api/member-status") {
    if (typeof value.active !== "boolean") throw failure("Membership status must be true or false");
    return members.updateOne({ _id: id(value.id) }, { $set: { active: value.active } });
  }
  if (path === "/api/remove-example") {
    const exampleMembers = await members.find({ example: true });
    const exampleEvents = await events.find({ example: true });
    await registrations.deleteMany({ $or: [{ memberId: { $in: exampleMembers.map(row => row._id) } }, { eventId: { $in: exampleEvents.map(row => row._id) } }] });
    await members.deleteMany({ example: true });
    await events.deleteMany({ example: true });
    return { removed: true };
  }
  throw failure("Not found", 404);
}

const server = createServer(async (request, response) => {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
  response.setHeader("Cache-Control", "no-store");
  try {
    if (!allowedHosts.has(request.headers.host)) throw failure("Unrecognized host", 403);
    const path = new URL(request.url, `http://${request.headers.host}`).pathname;
    if (path.startsWith("/api/")) {
      const supplied = Buffer.from(request.headers.authorization?.replace(/^Bearer /, "") || "");
      const expected = Buffer.from(token);
      if (token && (supplied.length !== expected.length || !timingSafeEqual(supplied, expected))) throw failure("Access token required", 401);
      response.setHeader("Content-Type", "application/json; charset=utf-8");
      if (request.method === "GET" && path === "/api/state") {
        response.end(JSON.stringify({ clubName: settings.clubName, mode: settings.mode,
          members: await members.find({}, { sort: { name: 1 } }), events: await events.find({}, { sort: { startsAt: 1 } }),
          registrations: await registrations.find() }));
        return;
      }
      if (request.method === "GET" && path === "/api/export") {
        response.setHeader("Content-Type", "application/x-ndjson");
        response.setHeader("Content-Disposition", 'attachment; filename="club-records.ndjson"');
        response.end(await records.exportAll());
        return;
      }
      if (request.method !== "POST" || !origins.has(request.headers.origin)) throw failure("Request origin or method refused", 403);
      const value = await body(request);
      const operation = writes.then(() => change(path, value));
      writes = operation.catch(() => undefined);
      response.end(JSON.stringify(await operation));
      return;
    }
    const assets = { "/": ["./index.html", "text/html"], "/club.js": ["./club.js", "text/javascript"] };
    if (request.method !== "GET" || !assets[path]) throw failure("Not found", 404);
    const [file, type] = assets[path];
    response.setHeader("Content-Type", type + "; charset=utf-8");
    response.end(await readFile(new URL(file, import.meta.url)));
  } catch (error) {
    response.statusCode = error.status || 500;
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.end(JSON.stringify({ error: error.status ? error.message : "The operation could not be completed" }));
  }
});
server.listen(port, "127.0.0.1", () => console.log(`Club evaluation: http://localhost:${port}`));
for (const name of ["SIGINT", "SIGTERM"]) process.once(name, () => {
  server.close(async () => { await writes; await records.close(); process.exit(0); });
});
