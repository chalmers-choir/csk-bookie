import { ordinaryPrice, ordinaryLine } from "../../support/pricing-fixtures";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { createApp } from "~/app";
import { createLocalSignIn, seedLocalStaff } from "~/auth/local-staff";
import { createStaffResolver } from "~/auth/sessions";
import type { StaffRole } from "~/auth/staff";
import { bookingTotalDue } from "~/features/bookings/price";
import { createPublicBooking } from "~/features/bookings/public-service";
import { bookings, tickets } from "~/features/bookings/tables";
import {
  organizerEvent,
  type OrganizerEventInput,
  type OrganizerEventPatch,
} from "~/features/events/organizer-contracts";
import { createOrganizerEvents } from "~/features/events/organizer-service";
import { lockEvent } from "~/features/events/reservations";
import {
  findPublicConcert,
  findPublishedEvent,
  listPublicConcerts,
} from "~/features/events/service";
import { events } from "~/features/events/tables";
import { insertEvent } from "../../support/fixtures";
import { createTestDatabase } from "../../support/test-db";

const staffEvents = "/api/staff/events";
const currentTime = "2027-04-01T12:00:00Z";
const draftInput: Extract<OrganizerEventInput, { slug: string }> = {
  slug: "spring-concert",
  title: "Spring concert",
  description: "Music for spring.",
  venue: "Concert Hall",
  schedule: {
    timeZone: "Europe/Stockholm",
    startsAtLocal: "2027-04-02T19:00",
    bookingOpensAtLocal: null,
    bookingClosesAtLocal: null,
  },
  capacity: 4,
  priceClasses: [ordinaryPrice()],
  allowReservations: true,
  currency: "SEK",
};

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let app: ReturnType<typeof createApp>;
let organizerAuth: Record<string, string>;
let doorAuth: Record<string, string>;
let assignedEventId: string;
let now = new Date(currentTime);

beforeAll(async () => {
  database = await createTestDatabase();
  const { db } = database;
  await insertEvent(db, {
    slug: "winter-concert",
    title: "Winter concert",
    venue: "Concert Hall",
    status: "published",
  });
  const [assignedEvent] = await db.select().from(events).where(eq(events.slug, "winter-concert"));
  if (!assignedEvent) throw new Error("Missing Door Staff Event");
  assignedEventId = assignedEvent.id;
  await seedLocalStaff(db);
  app = createApp({
    concerts: {
      get: (slug) => findPublicConcert(db, slug, now),
      list: () => listPublicConcerts(db, now),
    },
    getPublishedEvent: (slug) => findPublishedEvent(db, slug, () => now),
    reserveBooking: createPublicBooking(db, () => now),
    organizerEvents: createOrganizerEvents(db, () => now),
    resolveStaffActor: createStaffResolver(db),
    localSignIn: createLocalSignIn(db),
  });
  organizerAuth = await signIn("organizer");
  doorAuth = await signIn("door");
}, 30_000);

afterAll(async () => {
  await database?.close();
});

async function signIn(role: StaffRole) {
  const response = await app.request("/api/staff/dev/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ role, transport: "bearer" }),
  });
  expect(response.status).toBe(200);
  const { token } = await response.json();
  return { authorization: `Bearer ${token}` };
}

function createDraft(overrides: Partial<OrganizerEventInput> = {}) {
  return app.request(staffEvents, {
    method: "POST",
    headers: { ...organizerAuth, "content-type": "application/json" },
    body: JSON.stringify({ ...draftInput, ...overrides }),
  });
}

async function newDraft(overrides: Partial<OrganizerEventInput> = {}) {
  const response = await createDraft(overrides);
  expect(response.status).toBe(201);
  return organizerEvent.parse(await response.json());
}

function edit(eventId: string, changes: OrganizerEventPatch) {
  return app.request(`${staffEvents}/${eventId}`, {
    method: "PATCH",
    headers: { ...organizerAuth, "content-type": "application/json" },
    body: JSON.stringify(changes),
  });
}

function action(eventId: string, operation: "publish" | "unpublish" | "pause" | "resume") {
  return app.request(`${staffEvents}/${eventId}/${operation}`, {
    method: "POST",
    headers: organizerAuth,
  });
}

async function updated(response: Response) {
  expect(response.status).toBe(200);
  return organizerEvent.parse(await response.json());
}

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({ code });
}

test("only Organizers can access every Event administration operation", async () => {
  const eventPath = `${staffEvents}/${assignedEventId}`;
  const routes = [
    ["GET", staffEvents],
    ["POST", staffEvents],
    ["GET", eventPath],
    ["PATCH", eventPath],
    ["GET", `${eventPath}/preview`],
    ["POST", `${eventPath}/publish`],
    ["POST", `${eventPath}/unpublish`],
    ["POST", `${eventPath}/pause`],
    ["POST", `${eventPath}/resume`],
  ] as const;

  for (const [method, path] of routes) {
    const anonymous = await app.request(path, { method });
    expect(anonymous.headers.get("cache-control")).toBe("no-store");
    await expectError(anonymous, 401, "STAFF_SESSION_REQUIRED");
    await expectError(
      await app.request(path, { method, headers: doorAuth }),
      403,
      "STAFF_ACCESS_DENIED",
    );
  }

  const list = await app.request(staffEvents, { headers: organizerAuth });
  expect(list.status).toBe(200);
  expect(list.headers.get("cache-control")).toBe("no-store");
  expect(organizerEvent.array().parse(await list.json())).toContainEqual(
    expect.objectContaining({ id: assignedEventId, status: "published", hasBeenPublished: true }),
  );
});

test("previews private drafts and republishes the same link with slug and currency frozen", async () => {
  const draft = await newDraft({ title: " ", description: "" });
  const eventPath = `${staffEvents}/${draft.id}`;

  expect(draft).toMatchObject({
    status: "draft",
    bookingState: "closed",
    publicPath: null,
    hasBeenPublished: false,
    schedule: draftInput.schedule,
  });
  await expectError(await app.request("/api/events/spring-concert"), 404, "EVENT_NOT_FOUND");
  await expectError(await action(draft.id, "publish"), 409, "EVENT_COPY_REQUIRED");
  await expectError(await action(draft.id, "pause"), 409, "EVENT_NOT_PUBLISHED");
  await expectError(await action(draft.id, "resume"), 409, "EVENT_NOT_PUBLISHED");

  const copy = { title: "Vårkonsert", description: "Körmusik i vår." };
  const detail = await updated(
    await edit(draft.id, { ...copy, slug: "varkonsert", currency: "EUR" }),
  );
  expect(detail).toMatchObject({ ...copy, slug: "varkonsert", currency: "EUR" });

  const preview = await app.request(`${eventPath}/preview`, { headers: organizerAuth });
  expect(preview.status).toBe(200);
  expect(preview.headers.get("cache-control")).toBe("no-store");
  const previewCopy = await preview.json();
  expect(previewCopy).toMatchObject({ ...copy, startsAt: "2027-04-02T17:00:00.000Z" });
  expect(previewCopy).not.toHaveProperty("capacity");
  expect(await updated(await app.request(eventPath, { headers: organizerAuth }))).toEqual(detail);
  const list = await app.request(staffEvents, { headers: organizerAuth });
  expect(organizerEvent.array().parse(await list.json())).toContainEqual(detail);
  await expectError(await app.request("/api/events/varkonsert"), 404, "EVENT_NOT_FOUND");

  const published = await updated(await action(draft.id, "publish"));
  expect(published).toMatchObject({
    status: "published",
    bookingState: "open",
    publicPath: "/events/varkonsert",
    hasBeenPublished: true,
  });
  expect(previewCopy.bookingState).toBe("closed");
  const publicCopy = { ...previewCopy, bookingState: published.bookingState };
  expect(await (await app.request(`/api${published.publicPath}`)).json()).toEqual(publicCopy);
  await expectError(await edit(draft.id, { description: "" }), 409, "EVENT_COPY_REQUIRED");

  const unpublished = await updated(await action(draft.id, "unpublish"));
  expect(unpublished).toMatchObject({ status: "draft", publicPath: null, hasBeenPublished: true });
  await expectError(await app.request("/api/events/varkonsert"), 404, "EVENT_NOT_FOUND");
  await expectError(
    await edit(draft.id, { slug: "new-link" }),
    409,
    "EVENT_SLUG_OR_CURRENCY_LOCKED",
  );
  await expectError(
    await edit(draft.id, { currency: "SEK" }),
    409,
    "EVENT_SLUG_OR_CURRENCY_LOCKED",
  );

  expect(await updated(await action(draft.id, "publish"))).toEqual(published);
  expect(await (await app.request("/api/events/varkonsert")).json()).toEqual(publicCopy);
  await expectError(await app.request("/api/events/spring-concert"), 404, "EVENT_NOT_FOUND");
});

test("rejects duplicate slugs and invalid Event-local booking windows", async () => {
  const draft = await newDraft({ slug: "window-validation" });
  await expectError(await createDraft({ slug: draft.slug }), 409, "EVENT_SLUG_IN_USE");
  await expectError(await edit(draft.id, { slug: "winter-concert" }), 409, "EVENT_SLUG_IN_USE");
  expect(
    (await updated(await app.request(`${staffEvents}/${draft.id}`, { headers: organizerAuth })))
      .slug,
  ).toBe(draft.slug);

  for (const change of [
    { startsAtLocal: "2027-03-28T02:30" },
    { startsAtLocal: "2027-10-31T02:30" },
    { timeZone: "Europe/Unknown" },
    { bookingOpensAtLocal: "2027-04-02T19:00" },
    { bookingClosesAtLocal: "2027-04-02T19:01" },
    { bookingOpensAtLocal: "2027-04-02T18:00", bookingClosesAtLocal: "2027-04-02T18:00" },
  ]) {
    const schedule = { ...draftInput.schedule, ...change };
    await expectError(await edit(draft.id, { schedule }), 400, "INVALID_REQUEST");
  }
  await expectError(
    await createDraft({
      slug: "invalid-window",
      schedule: { ...draftInput.schedule, bookingClosesAtLocal: "2027-04-02T19:01" },
    }),
    400,
    "INVALID_REQUEST",
  );
  const result = await updated(
    await edit(draft.id, {
      schedule: {
        ...draftInput.schedule,
        bookingOpensAtLocal: "2027-03-21T09:00",
        bookingClosesAtLocal: "2027-04-02T19:00",
      },
    }),
  );
  expect(result.bookingOpensAt).toBe("2027-03-21T08:00:00.000Z");
  expect(result.bookingClosesAt).toBe(result.startsAt);
});

test("preserves the performance, Ticket inventory and snapshotted price after a Booking", async () => {
  const { db } = database;
  const draft = await newDraft({ slug: "reserved-performance" });
  await updated(await action(draft.id, "publish"));

  const [booking] = await db
    .insert(bookings)
    .values({
      eventId: draft.id,
      reference: "price-snapshot",
      bookerName: "Test Booking contact",
      bookerEmail: "guest@example.test",
      lines: [ordinaryLine(2, draft.priceClasses[0]!.onlinePriceMinor)],
      currency: draft.currency,
    })
    .returning();
  if (!booking) throw new Error("Missing test Booking");
  const issuedTickets = await db
    .insert(tickets)
    .values([
      {
        bookingId: booking.id,
        scanCode: "first-reserved-ticket",
        priceClassName: "Ordinary",
        number: 1,
      },
      {
        bookingId: booking.id,
        scanCode: "second-reserved-ticket",
        priceClassName: "Ordinary",
        number: 2,
      },
    ])
    .returning();

  await expectError(await action(draft.id, "unpublish"), 409, "EVENT_HAS_BOOKINGS");
  for (const changes of [
    { venue: "New venue" },
    { schedule: { ...draftInput.schedule, startsAtLocal: "2027-04-03T19:00" } },
    { schedule: { ...draftInput.schedule, startsAtLocal: "2027-04-02T20:00" } },
    { schedule: { ...draftInput.schedule, timeZone: "UTC", startsAtLocal: "2027-04-02T17:00" } },
  ]) {
    await expectError(await edit(draft.id, changes), 409, "EVENT_PERFORMANCE_LOCKED");
  }

  const changed = await updated(
    await edit(draft.id, {
      title: "Corrected title",
      description: "Corrected description.",
      priceClasses: [ordinaryPrice(15000)],
      capacity: 2,
      schedule: { ...draftInput.schedule, bookingClosesAtLocal: "2027-04-02T18:30" },
    }),
  );
  expect(changed).toMatchObject({
    title: "Corrected title",
    description: "Corrected description.",
    hasBookings: true,
    priceClasses: [ordinaryPrice(15000)],
    venue: draft.venue,
    startsAt: draft.startsAt,
    timeZone: draft.timeZone,
    bookingClosesAt: "2027-04-02T16:30:00.000Z",
    bookingState: "sold_out",
    reservedTicketCount: 2,
  });
  await expectError(await edit(draft.id, { capacity: 1 }), 409, "EVENT_CAPACITY_BELOW_RESERVED");

  const paused = await updated(await action(draft.id, "pause"));
  expect(paused).toEqual({ ...changed, bookingState: "closed", bookingsPaused: true });
  const guestPage = await app.request("/api/events/reserved-performance");
  expect(guestPage.status).toBe(200);
  const guestEvent = await guestPage.json();
  expect(guestEvent).toMatchObject({
    title: "Corrected title",
    priceClasses: [ordinaryPrice(15000)],
  });
  expect(guestEvent).not.toHaveProperty("reservedTicketCount");

  expect(await updated(await action(draft.id, "resume"))).toEqual(changed);
  expect(await updated(await edit(draft.id, { capacity: 3 }))).toMatchObject({
    capacity: 3,
    bookingState: "open",
    reservedTicketCount: 2,
  });

  const [storedBooking] = await db.select().from(bookings).where(eq(bookings.id, booking.id));
  const storedTickets = await db.select().from(tickets).where(eq(tickets.bookingId, booking.id));
  expect(storedBooking).toEqual(booking);
  expect(storedTickets).toHaveLength(issuedTickets.length);
  expect(storedTickets).toEqual(expect.arrayContaining(issuedTickets));
  expect(bookingTotalDue(booking.lines)).toBe(25000);
});

test("resume respects the inclusive opening and exclusive closing and start", async () => {
  const draft = await newDraft({
    slug: "scheduled-performance",
    schedule: {
      ...draftInput.schedule,
      bookingOpensAtLocal: "2027-04-02T16:00",
      bookingClosesAtLocal: "2027-04-02T18:00",
    },
  });
  await updated(await action(draft.id, "publish"));

  try {
    for (const [at, state] of [
      [currentTime, "not_yet_open"],
      ["2027-04-02T14:00:00Z", "open"],
      ["2027-04-02T16:00:00Z", "closed"],
    ] as const) {
      now = new Date(at);
      expect(await updated(await action(draft.id, "pause"))).toMatchObject({
        bookingState: "closed",
        bookingsPaused: true,
      });
      expect(await updated(await action(draft.id, "resume"))).toMatchObject({
        bookingState: state,
        bookingsPaused: false,
        bookingOpensAt: draft.bookingOpensAt,
        bookingClosesAt: draft.bookingClosesAt,
      });
    }

    const noExplicitClose = await updated(
      await edit(draft.id, {
        schedule: { ...draftInput.schedule, bookingClosesAtLocal: null },
      }),
    );
    expect(noExplicitClose.bookingState).toBe("open");
    now = new Date(draft.startsAt);
    expect(await updated(await action(draft.id, "pause"))).toMatchObject({
      bookingState: "closed",
    });
    expect(await updated(await action(draft.id, "resume"))).toMatchObject({
      bookingState: "closed",
    });
    await expectError(await edit(draft.id, { capacity: 10 }), 409, "EVENT_ALREADY_STARTED");
    await expectError(
      await edit(draft.id, {
        schedule: { ...draftInput.schedule, bookingClosesAtLocal: "2027-04-02T18:00" },
      }),
      409,
      "EVENT_ALREADY_STARTED",
    );
  } finally {
    now = new Date(currentTime);
  }
});

test("a capacity edit waits for the Event lock and counts a newly committed Ticket", async () => {
  const { db } = database;
  const draft = await newDraft({ slug: "competing-reservation", capacity: 1 });
  await updated(await action(draft.id, "publish"));
  let editResponse: ReturnType<typeof edit> | undefined;

  await db.transaction(async (tx) => {
    const locked = await lockEvent(tx, { slug: draft.slug });
    expect(locked?.id).toBe(draft.id);
    const [holder] = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
    const [booking] = await tx
      .insert(bookings)
      .values({
        eventId: draft.id,
        reference: "competing-booking",
        bookerName: "Test Booking contact",
        bookerEmail: "guest@example.test",
        lines: [ordinaryLine(1, draft.priceClasses[0]!.onlinePriceMinor)],
        currency: draft.currency,
      })
      .returning();
    if (!holder || !booking) throw new Error("Missing reservation fixture");
    await tx.insert(tickets).values({
      bookingId: booking.id,
      scanCode: "competing-ticket",
      priceClassName: "Ordinary",
      number: 1,
    });

    editResponse = edit(draft.id, { capacity: 0 });
    const deadline = performance.now() + 2000;
    do {
      const [activity] = await db.execute<{ waiting: boolean }>(sql`
        select exists (
          select 1 from pg_stat_activity
          where datname = current_database() and ${holder.pid} = any(pg_blocking_pids(pid))
        ) as waiting
      `);
      if (activity?.waiting) return;
      await Bun.sleep(10);
    } while (performance.now() < deadline);
    throw new Error("The capacity edit never waited for the Event row lock");
  });

  if (!editResponse) throw new Error("Missing capacity edit response");
  await expectError(await editResponse, 409, "EVENT_CAPACITY_BELOW_RESERVED");
  const detail = await app.request(`${staffEvents}/${draft.id}`, { headers: organizerAuth });
  expect(await updated(detail)).toMatchObject({ capacity: 1, reservedTicketCount: 1 });
});

test("publishes selected Performances together and shares prices while availability stays independent", async () => {
  now = new Date(currentTime);
  const first = await newDraft({ slug: "three-evenings" });
  const createSibling = async (day: number) => {
    const response = await app.request(staffEvents, {
      method: "POST",
      headers: { ...organizerAuth, "content-type": "application/json" },
      body: JSON.stringify({
        concertId: first.concertId,
        capacity: 10,
        venue: "Second hall",
        schedule: { ...draftInput.schedule, startsAtLocal: `2027-04-0${day}T19:00` },
      }),
    });
    expect(response.status).toBe(201);
    return organizerEvent.parse(await response.json());
  };
  const second = await createSibling(3);
  const third = await createSibling(4);
  const path = "/api/concerts/three-evenings";
  const batch = (performanceIds: string[]) =>
    app.request(`/api/staff/concerts/${first.concertId}/publish`, {
      method: "POST",
      headers: { ...organizerAuth, "content-type": "application/json" },
      body: JSON.stringify({ performanceIds }),
    });

  expect((await app.request(path)).status).toBe(404);
  expect((await batch([first.id, assignedEventId])).status).toBe(404);
  expect((await app.request(path)).status).toBe(404);
  expect((await batch([first.id, second.id])).status).toBe(200);
  const list = await (await app.request("/api/concerts")).json();
  expect(list.filter(({ slug }: { slug: string }) => slug === first.slug)).toMatchObject([
    { upcomingCount: 2 },
  ]);

  await updated(await edit(second.id, { priceClasses: [ordinaryPrice(15000)] }));
  await updated(await action(first.id, "pause"));
  const concert = await (await app.request(path)).json();
  expect(concert.performances).toMatchObject([
    { slug: first.slug, bookingState: "closed", priceClasses: [ordinaryPrice(15000)] },
    { slug: second.slug, bookingState: "open", priceClasses: [ordinaryPrice(15000)] },
  ]);
  expect((await app.request(`/api/events/${third.slug}`)).status).toBe(404);
  expect((await app.request(`/api/concerts/${second.slug}`)).status).toBe(200);

  now = new Date("2027-04-03T09:00:00Z");
  const overnight = await (await app.request(path)).json();
  expect(overnight.performances.map(({ started }: { started: boolean }) => started)).toEqual([
    true,
    false,
  ]);
  await updated(await action(first.id, "unpublish"));
  await updated(await action(second.id, "unpublish"));
  expect((await app.request(path)).status).toBe(404);
});
