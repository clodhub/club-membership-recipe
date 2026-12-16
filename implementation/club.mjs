import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createTransactionalState } from "./components/state/server/index.mjs";
import { createMemberships } from "./components/memberships/server/index.mjs";
import { createEventSchedules } from "./components/events/server/index.mjs";
import { createCapacityReservations } from "./components/capacity/server/index.mjs";
import { createEventRegistration } from "./components/registrations/server/index.mjs";
import { createAttendance } from "./components/attendance/server/index.mjs";
import { createClubWorkflow } from "./club-workflow.mjs";

const settings = JSON.parse(await readFile(new URL("./club.json", import.meta.url), "utf8"));
const port = Number(process.env.PORT || 8080);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("PORT must be between 1024 and 65535");
if (!["demo", "live"].includes(settings.mode)) throw new Error("Choose demo or live mode");
const token = process.env[settings.adminTokenEnv] || "";
if (settings.mode === "live" && (token.length < 24 || /example|placeholder|lorem/i.test(settings.clubName))) {
  throw new Error("Live mode needs a real club name and an access token of at least 24 characters");
}
const directory = fileURLToPath(new URL("./data", import.meta.url));
await mkdir(directory, { recursive: true });
const store = await createTransactionalState({ path: directory + "/club.sqlite" });
const context = { organisationId: "local-club", actorId: "club-owner", permissions: ["*"] };
const memberships = createMemberships({ store });
const events = createEventSchedules({ store });
const capacity = createCapacityReservations({ store });
const registrations = createEventRegistration({ store, capacity });
const attendance = createAttendance({ store, registrations });
const workflow = createClubWorkflow({ store, context, memberships, events, capacity, registrations, attendance });
if (settings.mode === "demo") {
  await workflow.change("/api/members", { requestId: "example-member", name: "Example Member", email: "member@example.invalid", example: true });
  await workflow.change("/api/events", { requestId: "example-event", title: "Example welcome evening",
    startsAt: "2030-06-01T18:00:00.000Z", capacity: 20, timeZone: "UTC", example: true });
}
const initial = await workflow.state();
if (settings.mode === "live" && (initial.members.some(row => row.example) || initial.events.some(row => row.example))) {
  throw new Error("Remove example members and events before using live mode");
}
const allowedHosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);
const origins = new Set([...allowedHosts].map(host => `http://${host}`));
const text = (value, limit) => {
  if (typeof value !== "string" || !value.trim() || value.length > limit) throw Object.assign(new Error("Invalid text"), { status: 400 });
  return value.trim();
};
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
        response.end(JSON.stringify({ clubName: settings.clubName, mode: settings.mode, ...await workflow.state() }));
        return;
      }
      if (request.method === "GET" && path === "/api/export") {
        await writes;
        response.setHeader("Content-Type", "application/json");
        response.setHeader("Content-Disposition", 'attachment; filename="club-records.json"');
        response.end(JSON.stringify(await workflow.exportAll()));
        return;
      }
      if (request.method !== "POST" || !origins.has(request.headers.origin)) throw failure("Request origin or method refused", 403);
      const value = await body(request);
      const operation = writes.then(() => workflow.change(path, value));
      writes = operation.catch(() => undefined);
      response.end(JSON.stringify(await operation));
      return;
    }
    const assets = { "/": ["./index.html", "text/html"], "/club.js": ["./club.js", "text/javascript"],
      "/request-client.mjs": ["./request-client.mjs", "text/javascript"] };
    if (request.method !== "GET" || !assets[path]) throw failure("Not found", 404);
    const [file, type] = assets[path];
    response.setHeader("Content-Type", type + "; charset=utf-8");
    response.end(await readFile(new URL(file, import.meta.url)));
  } catch (error) {
    response.statusCode = error.status || ({ invalid_input: 400, unauthorised: 401, forbidden: 403, not_found: 404, conflict: 409, unavailable: 503, unknown_outcome: 503 }[error.code]) || 500;
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.end(JSON.stringify({ error: error.status || error.code ? error.message : "The operation could not be completed" }));
  }
});
server.listen(port, "127.0.0.1", () => console.log(`Club evaluation: http://localhost:${port}`));
for (const name of ["SIGINT", "SIGTERM"]) process.once(name, () => {
  server.close(async () => { await writes; await store.close(); process.exit(0); });
});
