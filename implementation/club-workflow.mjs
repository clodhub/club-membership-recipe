import { createWorkflow } from "./workflow.mjs";

const fail = (code, message = code) => { throw Object.assign(new Error(message), { code }); };
const text = (value, limit = 200) => {
  if (typeof value !== "string" || !value.trim() || value.length > limit) fail("invalid_input", "Invalid text");
  return value.trim();
};
const fields = {
  "/api/members": [["name"], ["email", "example"]],
  "/api/events": [["title", "startsAt", "capacity"], ["endsAt", "timeZone", "example"]],
  "/api/register": [["memberId", "eventId"], []],
  "/api/attendance": [["id", "attended"], []],
  "/api/member-status": [["id", "active"], []],
  "/api/remove-example": [[], []],
};

export function createClubWorkflow({ store, memberships, events, capacity, registrations, attendance, context }) {
  const run = createWorkflow(store, "club-commands", context);
  const contacts = async () => (await store.read(context, "club-contacts"))?.contacts ?? [];
  const putContact = (key, input) => store.change(context, "club-contacts", "create", key, input, current => {
    const state = current ?? { contacts: [] };
    const contact = { id: key, ...input };
    state.contacts.push(contact);
    return { state, result: contact };
  });
  async function change(path, value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) fail("invalid_input");
    const { requestId, ...input } = value;
    if (!Object.hasOwn(fields, path)) fail("not_found");
    const [required, optional] = fields[path];
    if (required.some(key => !Object.hasOwn(input, key)) || Object.keys(input).some(key => ![...required, ...optional].includes(key))
        || Object.hasOwn(input, "example") && typeof input.example !== "boolean") fail("invalid_input");
    return run(requestId, { path, input }, async command => {
      const at = command.startedAt;
      if (path === "/api/members") {
        if (input.email !== undefined && typeof input.email !== "string") fail("invalid_input");
        const name = text(input.name, 120), email = input.email?.trim() ?? "";
        if (email.length > 200 || email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/u.test(email)) fail("invalid_input", "Invalid email address");
        const contact = await putContact(requestId, { name, email, example: Boolean(input.example) });
        await memberships.enrol(context, requestId, { subjectId: contact.id, planId: "club", startsAt: at, endsAt: null });
        return { id: contact.id };
      }
      if (path === "/api/events") {
        if (typeof input.startsAt !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(input.startsAt)
            || !Number.isFinite(Date.parse(input.startsAt)) || new Date(input.startsAt).toISOString() !== input.startsAt) fail("invalid_input", "Invalid event date");
        const startsAt = input.startsAt;
        const endsAt = input.endsAt ?? new Date(Date.parse(startsAt) + 2 * 60 * 60 * 1000).toISOString();
        if (!Number.isInteger(input.capacity) || input.capacity < 1 || input.capacity > 5000) fail("invalid_input", "Invalid event capacity");
        const resourceId = "event-" + requestId;
        const event = await events.create(context, requestId, { title: text(input.title, 160), venueId: resourceId,
          startsAt, endsAt, timeZone: input.timeZone ?? "UTC" });
        await capacity.defineResource(context, requestId, { id: resourceId, kind: "occurrence", capacity: input.capacity });
        if (input.example) await store.change(context, "club-example-events", "mark", requestId, { id: event.id }, current => {
          const state = current ?? { ids: [] };
          state.ids.push(event.id);
          return { state, result: null };
        });
        return { id: event.id };
      }
      if (path === "/api/register") {
        const memberId = text(input.memberId), eventId = text(input.eventId);
        const event = await command.step("registration", async () => {
          const event = await events.get(context, eventId);
          const member = (await memberships.list(context)).filter(row => row.subjectId === memberId);
          const active = await Promise.all(member.map(row => memberships.statusAt(context, row.id, at)));
          if (!active.includes("active") || event.status !== "scheduled") fail("conflict", "An active membership and scheduled event are required");
          return event;
        });
        const allocation = await capacity.hold(context, requestId, { resourceId: event.venueId,
          window: { kind: "occurrence", occurrenceId: event.id }, quantity: 1,
          expiresAt: new Date(Date.parse(at) + 10 * 60 * 1000).toISOString(),
          reference: memberId });
        await capacity.confirm(context, requestId, allocation.id);
        try {
          const row = await registrations.register(context, requestId, { eventId, subjectId: memberId, allocationId: allocation.id });
          return { id: row.id };
        } catch (error) {
          if (["conflict", "invalid_input", "not_found"].includes(error.code)) await capacity.release(context, requestId, allocation.id);
          throw error;
        }
      }
      if (path === "/api/attendance") {
        const id = text(input.id);
        if (typeof input.attended !== "boolean") fail("invalid_input");
        if (input.attended) return attendance.checkIn(context, requestId, id);
        const row = (await attendance.list(context)).find(item => item.registrationId === id);
        if (!row) fail("not_found");
        return attendance.correct(context, requestId, { id: row.id, attended: false, reason: "Club staff correction" });
      }
      if (path === "/api/member-status") {
        const id = text(input.id);
        if (typeof input.active !== "boolean") fail("invalid_input");
        if (!(await contacts()).some(row => row.id === id)) fail("not_found", "Member does not exist");
        const rows = (await memberships.list(context)).filter(row => row.subjectId === id);
        const statuses = await Promise.all(rows.map(row => memberships.statusAt(context, row.id, at)));
        if (input.active) {
          if (statuses.includes("active")) return { id, active: true };
          await memberships.enrol(context, requestId, { subjectId: id, planId: "club", startsAt: at, endsAt: null });
        } else {
          for (let index = 0; index < rows.length; index++) if (statuses[index] === "active") await memberships.end(context, requestId + "-" + index, rows[index].id);
        }
        return { id, active: input.active };
      }
      if (path === "/api/remove-example") {
        const ids = (await contacts()).filter(row => row.example).map(row => row.id);
        const eventIds = (await store.read(context, "club-example-events"))?.ids ?? [];
        for (const registration of await registrations.list(context)) if (ids.includes(registration.subjectId) || eventIds.includes(registration.eventId)) {
          await registrations.cancel(context, requestId + "-" + registration.id, registration.id);
          await capacity.release(context, requestId + "-" + registration.id, registration.allocationId);
        }
        for (const event of await events.list(context)) if (eventIds.includes(event.id) && event.status === "scheduled") {
          await events.cancel(context, requestId + "-" + event.id, { id: event.id, revision: event.revision });
        }
        for (const membership of await memberships.list(context)) if (ids.includes(membership.subjectId)) {
          await memberships.end(context, requestId + "-" + membership.id, membership.id);
        }
        await store.change(context, "club-contacts", "removeExamples", requestId, {}, state => {
          state ??= { contacts: [] };
          state.contacts = state.contacts.filter(row => !row.example);
          return { state, result: null };
        });
        return { removed: true };
      }
      fail("not_found");
    });
  }
  return {
    change,
    async state() {
      const members = await contacts(), membershipRows = await memberships.list(context), at = new Date().toISOString();
      const events_ = await events.list(context), registrations_ = await registrations.list(context), attendance_ = await attendance.list(context);
      const exampleEvents = (await store.read(context, "club-example-events"))?.ids ?? [];
      const active = new Set();
      for (const row of membershipRows) if (await memberships.statusAt(context, row.id, at) === "active") active.add(row.subjectId);
      return {
        members: members.map(row => ({ _id: row.id, name: row.name, email: row.email, example: row.example, active: active.has(row.id) })),
        events: await Promise.all(events_.filter(row => row.status === "scheduled").map(async row => ({
          _id: row.id, title: row.title, startsAt: row.startsAt, endsAt: row.endsAt, timeZone: row.timeZone,
          capacity: (await capacity.getResource(context, row.venueId)).capacity,
          example: exampleEvents.includes(row.id),
        }))),
        registrations: registrations_.filter(row => row.status === "active").map(row => ({
          _id: row.id, eventId: row.eventId, memberId: row.subjectId,
          attended: attendance_.find(item => item.registrationId === row.id)?.attended ?? false,
        })),
      };
    },
    async exportAll() {
      return {
        format: 1, organisationId: context.organisationId, requiresQuiescence: true,
        contacts: await store.exportAll(context, "club-contacts"),
        commands: await store.exportAll(context, "club-commands"),
        exampleEvents: await store.exportAll(context, "club-example-events"),
        memberships: await memberships.exportAll(context), events: await events.exportAll(context),
        capacity: await capacity.exportAll(context), registrations: await registrations.exportAll(context),
        attendance: await attendance.exportAll(context),
      };
    },
  };
}
