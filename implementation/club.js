const element = id => document.getElementById(id);
const headers = () => ({ authorization: `Bearer ${element("access-token").value}`, "content-type": "application/json" });
const request = createRequests({ headers, storage: sessionStorage, storageKey: "club-pending-requests" });
function button(label, action) {
  const control = document.createElement("button");
  control.textContent = label;
  control.addEventListener("click", () => perform(action));
  return control;
}
function item(list, title, detail) {
  const row = document.createElement("li"), heading = document.createElement("strong"), note = document.createElement("small");
  heading.textContent = title;
  note.textContent = detail;
  row.append(heading, note);
  element(list).append(row);
  return row;
}
function choices(id, rows, label) {
  const select = element(id);
  select.replaceChildren();
  for (const row of rows) {
    const option = document.createElement("option");
    option.value = row._id;
    option.textContent = label(row);
    select.append(option);
  }
}
async function refresh() {
  const state = await (await request("/api/state")).json();
  element("club-name").textContent = state.clubName;
  document.title = state.clubName;
  for (const name of ["members", "events", "registrations"]) element(name).replaceChildren();
  for (const member of state.members) {
    const row = item("members", member.name, `${member.email || "No email"} | ${member.active ? "Active" : "Paused"}${member.example ? " | Example" : ""}`);
    row.append(button(member.active ? "Pause membership" : "Activate membership",
      () => request("/api/member-status", { id: member._id, active: !member.active })));
  }
  for (const event of state.events) {
    const registrations = state.registrations.filter(row => row.eventId === event._id);
    item("events", event.title, `${new Date(event.startsAt).toLocaleString()} | ${registrations.length}/${event.capacity} registered${event.example ? " | Example" : ""}`);
  }
  for (const registration of state.registrations) {
    const member = state.members.find(row => row._id === registration.memberId);
    const event = state.events.find(row => row._id === registration.eventId);
    const row = item("registrations", `${member?.name || "Removed member"} - ${event?.title || "Removed event"}`,
      registration.attended ? "Attended" : "Registered");
    row.append(button(registration.attended ? "Undo attendance" : "Mark attended",
      () => request("/api/attendance", { id: registration._id, attended: !registration.attended })));
  }
  choices("member-choice", state.members.filter(row => row.active), row => row.name);
  choices("event-choice", state.events, row => row.title);
}
async function perform(action) {
  element("message").textContent = "";
  try { await action(); await refresh(); } catch (error) { element("message").textContent = error.message; }
  element("retry-pending").hidden = request.pending().length === 0;
}
element("retry-pending").addEventListener("click", () => perform(async () => {
  for (const { path, input } of request.pending()) await request(path, input);
}));
for (const [id, route] of [["member-form", "/api/members"], ["event-form", "/api/events"], ["registration-form", "/api/register"]]) {
  element(id).addEventListener("submit", event => {
    event.preventDefault();
    const form = event.currentTarget, values = Object.fromEntries(new FormData(form));
    if (id === "event-form") {
      values.capacity = Number(values.capacity);
      values.startsAt = new Date(values.startsAt).toISOString();
      values.timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    }
    const submit = form.querySelector("button");
    submit.disabled = true;
    perform(async () => { await request(route, values); form.reset(); }).finally(() => { submit.disabled = false; });
  });
}
element("refresh").addEventListener("click", () => perform(async () => {}));
element("remove-examples").addEventListener("click", () => {
  if (confirm("Remove the marked example members and events?")) perform(() => request("/api/remove-example", {}));
});
element("export").addEventListener("click", async () => {
  try {
    const blob = await (await request("/api/export")).blob();
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "club-records.json";
    link.click();
    URL.revokeObjectURL(link.href);
  } catch (error) { element("message").textContent = error.message; }
});
perform(async () => {});
import { createRequests } from "./request-client.mjs";
