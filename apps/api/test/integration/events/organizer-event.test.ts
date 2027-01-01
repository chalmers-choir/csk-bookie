import { ordinaryPrice, ordinaryLine, ordinaryQuote } from "../../support/pricing-fixtures";
import { randomUUID } from "node:crypto";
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
  organizerPerformance,
  type OrganizerEventInput,
  type OrganizerEventPatch,
  type PerformanceInput,
  type PerformancePatch,
} from "~/features/events/organizer-contracts";
import { createOrganizerEvents } from "~/features/events/organizer-service";
import { lockPerformance } from "~/features/events/reservations";
import { findPublicEvent, listPublicEvents } from "~/features/events/service";
import { createOnlineCheckout } from "~/features/payments/online-checkout";
import { onlineCheckouts } from "~/features/payments/tables";
import { ticketDeliveries } from "~/features/ticket-delivery/tables";
import { insertEvent } from "../../support/fixtures";
import { createTestDatabase } from "../../support/test-db";

const staffEvents = "/api/staff/events";
const staffPerformances = "/api/staff/performances";
const currentTime = "2027-04-01T12:00:00Z";
const eventInput: OrganizerEventInput = {
  slug: "spring-concert",
  title: "Spring concert",
  summary: "Music for spring.",
  body: "Choral music for the new season.",
  priceClasses: [ordinaryPrice()],
  allowReservations: true,
  currency: "SEK",
  venue: "Concert Hall",
  address: "Götaplatsen 8, Göteborg",
};
const performanceInput: PerformanceInput = {
  schedule: {
    timeZone: "Europe/Stockholm",
    startsAtLocal: "2027-04-02T19:00",
    bookingOpensAtLocal: null,
    bookingClosesAtLocal: null,
  },
  capacity: 4,
};

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let app: ReturnType<typeof createApp>;
let organizerAuth: Record<string, string>;
let doorAuth: Record<string, string>;
let assignedEventId: string;
let assignedPerformanceId: string;
let now = new Date(currentTime);

beforeAll(async () => {
  database = await createTestDatabase();
  const { db } = database;
  const assigned = await insertEvent(db, {
    slug: "winter-concert",
    title: "Winter concert",
    venue: "Concert Hall",
    status: "published",
  });
  assignedEventId = assigned.eventId;
  assignedPerformanceId = assigned.id;
  await seedLocalStaff(db);
  app = createApp({
    events: {
      list: () => listPublicEvents(db, now),
      get: (slug, origin) => findPublicEvent(db, { slug }, { origin, now }),
    },
    reserveBooking: createPublicBooking(db, () => now),
    onlineCheckout: createOnlineCheckout(db, {
      returnOrigin: "https://bookie.example",
      webhookOrigin: "https://bookie.example",
      provider: {
        create: async () => {
          throw new Error("Unexpected provider call");
        },
        get: async () => {
          throw new Error("Unexpected provider call");
        },
        refund: async () => {
          throw new Error("Unexpected provider call");
        },
        listRefunds: async () => {
          throw new Error("Unexpected provider call");
        },
      },
    }),
    organizerEvents: createOrganizerEvents(db, { clock: () => now }),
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

function send(method: string, path: string, body?: unknown) {
  return app.request(path, {
    method,
    headers:
      body === undefined ? organizerAuth : { ...organizerAuth, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function createEvent(overrides: Partial<OrganizerEventInput> = {}) {
  return send("POST", staffEvents, { ...eventInput, ...overrides });
}

async function newEvent(overrides: Partial<OrganizerEventInput> = {}) {
  const response = await createEvent(overrides);
  expect(response.status).toBe(201);
  return organizerEvent.parse(await response.json());
}

function addPerformance(eventId: string, overrides: Partial<PerformanceInput> = {}) {
  return send("POST", `${staffEvents}/${eventId}/performances`, {
    ...performanceInput,
    ...overrides,
  });
}

/** A new Event with one draft Performance. */
async function newShow(
  eventOverrides: Partial<OrganizerEventInput> = {},
  overrides: Partial<PerformanceInput> = {},
) {
  const event = await newEvent(eventOverrides);
  const response = await addPerformance(event.id, overrides);
  expect(response.status).toBe(201);
  return { event, performance: organizerPerformance.parse(await response.json()) };
}

function editEvent(eventId: string, changes: OrganizerEventPatch) {
  return send("PATCH", `${staffEvents}/${eventId}`, changes);
}

function editPerformance(performanceId: string, changes: PerformancePatch) {
  return send("PATCH", `${staffPerformances}/${performanceId}`, changes);
}

function action(performanceId: string, operation: "publish" | "unpublish" | "pause" | "resume") {
  return send("POST", `${staffPerformances}/${performanceId}/${operation}`);
}

async function updatedEvent(response: Response) {
  expect(response.status).toBe(200);
  return organizerEvent.parse(await response.json());
}

async function updated(response: Response) {
  expect(response.status).toBe(200);
  return organizerPerformance.parse(await response.json());
}

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({ code });
}

test("only Organizers can access every Event administration operation", async () => {
  const eventPath = `${staffEvents}/${assignedEventId}`;
  const performancePath = `${staffPerformances}/${assignedPerformanceId}`;
  const routes = [
    ["GET", staffEvents],
    ["POST", staffEvents],
    ["GET", eventPath],
    ["PATCH", eventPath],
    ["GET", `${eventPath}/preview`],
    ["POST", `${eventPath}/publish`],
    ["POST", `${eventPath}/performances`],
    ["PATCH", performancePath],
    ["DELETE", performancePath],
    ["POST", `${performancePath}/publish`],
    ["POST", `${performancePath}/unpublish`],
    ["POST", `${performancePath}/pause`],
    ["POST", `${performancePath}/resume`],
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
    expect.objectContaining({
      id: assignedEventId,
      hasBeenPublished: true,
      performances: [expect.objectContaining({ id: assignedPerformanceId, status: "published" })],
    }),
  );
});

test("previews a private draft and republishes at the same link with slug and currency frozen", async () => {
  const draft = await newEvent({ title: " ", summary: "", body: "" });
  expect(draft).toMatchObject({
    publicPath: null,
    hasBeenPublished: false,
    paymentNote: null,
    performances: [],
  });
  const created = await addPerformance(draft.id);
  expect(created.status).toBe(201);
  const show = organizerPerformance.parse(await created.json());
  expect(show).toMatchObject({
    eventId: draft.id,
    status: "draft",
    bookingState: "closed",
    hasBeenPublished: false,
    schedule: performanceInput.schedule,
  });

  await expectError(await app.request("/api/events/spring-concert"), 404, "EVENT_NOT_FOUND");
  await expectError(await action(show.id, "publish"), 409, "EVENT_COPY_REQUIRED");
  await expectError(await action(show.id, "pause"), 409, "PERFORMANCE_NOT_PUBLISHED");
  await expectError(await action(show.id, "resume"), 409, "PERFORMANCE_NOT_PUBLISHED");

  await updatedEvent(
    await editEvent(draft.id, { title: "Vårkonsert", summary: "Körmusik i vår." }),
  );
  await expectError(await action(show.id, "publish"), 409, "EVENT_COPY_REQUIRED");

  const copy = {
    title: "Vårkonsert",
    summary: "Körmusik i vår.",
    body: "Kören sjunger vårsånger.\n\nEfteråt bjuder vi på fika.",
    paymentNote: "Biljetter kan också köpas i dörren med Swish eller kontanter.",
  };
  const detail = await updatedEvent(
    await editEvent(draft.id, { ...copy, slug: "varkonsert", currency: "EUR" }),
  );
  expect(detail).toMatchObject({ ...copy, slug: "varkonsert", currency: "EUR" });

  const preview = await app.request(`${staffEvents}/${draft.id}/preview`, {
    headers: organizerAuth,
  });
  expect(preview.status).toBe(200);
  expect(preview.headers.get("cache-control")).toBe("no-store");
  const previewCopy = await preview.json();
  expect(previewCopy).toMatchObject({
    ...copy,
    performances: [{ id: show.id, startsAt: "2027-04-02T17:00:00.000Z", bookingState: "closed" }],
  });
  expect(previewCopy.performances[0]).not.toHaveProperty("capacity");
  expect(
    await updatedEvent(await app.request(`${staffEvents}/${draft.id}`, { headers: organizerAuth })),
  ).toEqual(detail);
  const list = await app.request(staffEvents, { headers: organizerAuth });
  expect(organizerEvent.array().parse(await list.json())).toContainEqual(detail);
  await expectError(await app.request("/api/events/varkonsert"), 404, "EVENT_NOT_FOUND");

  const published = await updated(await action(show.id, "publish"));
  expect(published).toMatchObject({
    status: "published",
    bookingState: "open",
    hasBeenPublished: true,
  });
  const publishedEvent = await updatedEvent(
    await app.request(`${staffEvents}/${draft.id}`, { headers: organizerAuth }),
  );
  expect(publishedEvent).toMatchObject({
    publicPath: "/events/varkonsert",
    hasBeenPublished: true,
  });
  const publicCopy = {
    ...previewCopy,
    performances: [{ ...previewCopy.performances[0], bookingState: "open" }],
  };
  expect(await (await app.request(`/api${publishedEvent.publicPath}`)).json()).toEqual(publicCopy);
  await expectError(await editEvent(draft.id, { body: " " }), 409, "EVENT_COPY_REQUIRED");
  await expectError(await editEvent(draft.id, { summary: "" }), 409, "EVENT_COPY_REQUIRED");

  const unpublished = await updated(await action(show.id, "unpublish"));
  expect(unpublished).toMatchObject({ status: "draft", hasBeenPublished: true });
  await expectError(await app.request("/api/events/varkonsert"), 404, "EVENT_NOT_FOUND");
  await expectError(
    await editEvent(draft.id, { slug: "new-link" }),
    409,
    "EVENT_SLUG_OR_CURRENCY_LOCKED",
  );
  await expectError(
    await editEvent(draft.id, { currency: "SEK" }),
    409,
    "EVENT_SLUG_OR_CURRENCY_LOCKED",
  );
  await expectError(
    await send("DELETE", `${staffPerformances}/${show.id}`),
    409,
    "PERFORMANCE_PUBLISHED",
  );

  expect(await updated(await action(show.id, "publish"))).toEqual(published);
  expect(await (await app.request("/api/events/varkonsert")).json()).toEqual(publicCopy);
  await expectError(await app.request("/api/events/spring-concert"), 404, "EVENT_NOT_FOUND");
});

test("rejects duplicate slugs and invalid local booking windows", async () => {
  const { event, performance } = await newShow({ slug: "window-validation" });
  await expectError(await createEvent({ slug: event.slug }), 409, "EVENT_SLUG_IN_USE");
  await expectError(
    await editEvent(event.id, { slug: "winter-concert" }),
    409,
    "EVENT_SLUG_IN_USE",
  );
  expect(
    (
      await updatedEvent(
        await app.request(`${staffEvents}/${event.id}`, { headers: organizerAuth }),
      )
    ).slug,
  ).toBe(event.slug);

  for (const change of [
    { startsAtLocal: "2027-03-28T02:30" },
    { startsAtLocal: "2027-10-31T02:30" },
    { timeZone: "Europe/Unknown" },
    { bookingOpensAtLocal: "2027-04-02T19:00" },
    { bookingClosesAtLocal: "2027-04-02T19:01" },
    { bookingOpensAtLocal: "2027-04-02T18:00", bookingClosesAtLocal: "2027-04-02T18:00" },
  ]) {
    const schedule = { ...performanceInput.schedule, ...change };
    await expectError(await editPerformance(performance.id, { schedule }), 400, "INVALID_REQUEST");
  }
  await expectError(
    await addPerformance(event.id, {
      schedule: { ...performanceInput.schedule, bookingClosesAtLocal: "2027-04-02T19:01" },
    }),
    400,
    "INVALID_REQUEST",
  );
  const result = await updated(
    await editPerformance(performance.id, {
      schedule: {
        ...performanceInput.schedule,
        bookingOpensAtLocal: "2027-03-21T09:00",
        bookingClosesAtLocal: "2027-04-02T19:00",
      },
    }),
  );
  expect(result.schedule.bookingOpensAtLocal).toBe("2027-03-21T09:00");
  expect(result.schedule.bookingClosesAtLocal).toBe(result.schedule.startsAtLocal);
});

test("deletes a draft Performance that was never published", async () => {
  const { event, performance } = await newShow({ slug: "mistaken-performance" });
  const response = await send("DELETE", `${staffPerformances}/${performance.id}`);
  expect(response.status).toBe(204);
  expect(
    (
      await updatedEvent(
        await app.request(`${staffEvents}/${event.id}`, { headers: organizerAuth }),
      )
    ).performances,
  ).toEqual([]);
  await expectError(
    await send("DELETE", `${staffPerformances}/${performance.id}`),
    404,
    "PERFORMANCE_NOT_FOUND",
  );
});

test("preserves the Performance, Ticket inventory and snapshotted price after a Booking", async () => {
  const { db } = database;
  const { event, performance: show } = await newShow({ slug: "reserved-performance" });
  await updated(await action(show.id, "publish"));

  const [booking] = await db
    .insert(bookings)
    .values({
      performanceId: show.id,
      reference: "price-snapshot",
      bookerName: "Test Booking contact",
      bookerEmail: "guest@example.test",
      lines: [ordinaryLine(2, event.priceClasses[0]!.onlinePriceMinor)],
      currency: event.currency!,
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

  await expectError(await action(show.id, "unpublish"), 409, "PERFORMANCE_HAS_BOOKINGS");
  for (const changes of [
    { locationOverride: { venue: "New venue", address: "Kungsgatan 1, Göteborg" } },
    { schedule: { ...performanceInput.schedule, startsAtLocal: "2027-04-03T19:00" } },
    { schedule: { ...performanceInput.schedule, startsAtLocal: "2027-04-02T20:00" } },
    {
      schedule: {
        ...performanceInput.schedule,
        timeZone: "UTC",
        startsAtLocal: "2027-04-02T17:00",
      },
    },
  ]) {
    await expectError(await editPerformance(show.id, changes), 409, "PERFORMANCE_LOCKED");
  }

  const changedEvent = await updatedEvent(
    await editEvent(event.id, {
      title: "Corrected title",
      summary: "Corrected summary.",
      priceClasses: [ordinaryPrice(15000)],
    }),
  );
  expect(changedEvent).toMatchObject({
    title: "Corrected title",
    priceClasses: [ordinaryPrice(15000)],
  });
  const changed = await updated(
    await editPerformance(show.id, {
      capacity: 2,
      schedule: { ...performanceInput.schedule, bookingClosesAtLocal: "2027-04-02T18:30" },
    }),
  );
  expect(changed).toMatchObject({
    hasBookings: true,
    venue: show.venue,
    startsAt: show.startsAt,
    timeZone: show.timeZone,
    bookingState: "sold_out",
    reservedTicketCount: 2,
  });
  expect(changed.schedule.bookingClosesAtLocal).toBe("2027-04-02T18:30");
  await expectError(
    await editPerformance(show.id, { capacity: 1 }),
    409,
    "PERFORMANCE_CAPACITY_BELOW_RESERVED",
  );

  const paused = await updated(await action(show.id, "pause"));
  expect(paused).toEqual({ ...changed, bookingState: "closed", bookingsPaused: true });
  const guestPage = await app.request("/api/events/reserved-performance");
  expect(guestPage.status).toBe(200);
  const guestEvent = await guestPage.json();
  expect(guestEvent).toMatchObject({
    title: "Corrected title",
    priceClasses: [ordinaryPrice(15000)],
  });
  expect(guestEvent.performances[0]).not.toHaveProperty("reservedTicketCount");

  expect(await updated(await action(show.id, "resume"))).toEqual(changed);
  expect(await updated(await editPerformance(show.id, { capacity: 3 }))).toMatchObject({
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
  const { performance: show } = await newShow(
    { slug: "scheduled-performance" },
    {
      schedule: {
        ...performanceInput.schedule,
        bookingOpensAtLocal: "2027-04-02T16:00",
        bookingClosesAtLocal: "2027-04-02T18:00",
      },
    },
  );
  await updated(await action(show.id, "publish"));

  try {
    for (const [at, state] of [
      [currentTime, "not_yet_open"],
      ["2027-04-02T14:00:00Z", "open"],
      ["2027-04-02T16:00:00Z", "closed"],
    ] as const) {
      now = new Date(at);
      expect(await updated(await action(show.id, "pause"))).toMatchObject({
        bookingState: "closed",
        bookingsPaused: true,
      });
      expect(await updated(await action(show.id, "resume"))).toMatchObject({
        bookingState: state,
        bookingsPaused: false,
        schedule: show.schedule,
      });
    }

    const noExplicitClose = await updated(
      await editPerformance(show.id, {
        schedule: { ...performanceInput.schedule, bookingClosesAtLocal: null },
      }),
    );
    expect(noExplicitClose.bookingState).toBe("open");
    now = new Date(show.startsAt);
    expect(await updated(await action(show.id, "pause"))).toMatchObject({
      bookingState: "closed",
    });
    expect(await updated(await action(show.id, "resume"))).toMatchObject({
      bookingState: "closed",
      started: true,
    });
    await expectError(
      await editPerformance(show.id, { capacity: 10 }),
      409,
      "PERFORMANCE_ALREADY_STARTED",
    );
    await expectError(
      await editPerformance(show.id, {
        schedule: { ...performanceInput.schedule, bookingClosesAtLocal: "2027-04-02T18:00" },
      }),
      409,
      "PERFORMANCE_ALREADY_STARTED",
    );
    await updated(await action(show.id, "unpublish"));
    expect(await updated(await action(show.id, "publish"))).toMatchObject({
      status: "published",
      started: true,
      bookingState: "closed",
    });
  } finally {
    now = new Date(currentTime);
  }
});

test("publishes and corrects a historical Event without issuing Tickets or taking new payments", async () => {
  const { db } = database;
  const previousTickets = await db.select().from(tickets);
  const previousDeliveries = await db.select().from(ticketDeliveries);
  const pastSchedule = {
    ...performanceInput.schedule,
    startsAtLocal: "2000-05-17T19:00",
  };
  const { event, performance: historical } = await newShow(
    { slug: "historical-concert", allowOnline: true },
    { schedule: pastSchedule },
  );
  expect(historical).toMatchObject({ status: "draft", started: true, bookingState: "closed" });
  await expectError(await app.request("/api/events/historical-concert"), 404, "EVENT_NOT_FOUND");

  expect(await updated(await action(historical.id, "publish"))).toMatchObject({
    status: "published",
    started: true,
    bookingState: "closed",
  });
  expect(await (await app.request("/api/events/historical-concert")).json()).toMatchObject({
    performances: [{ id: historical.id, started: true, bookingState: "closed" }],
  });
  expect(await (await app.request("/api/events")).json()).toContainEqual(
    expect.objectContaining({ slug: event.slug, upcomingCount: 0 }),
  );

  // Historical copy and a recorded time can be corrected without exposing booking.
  await updatedEvent(await editEvent(event.id, { title: "Historical concert, corrected" }));
  expect(
    await updated(
      await editPerformance(historical.id, {
        schedule: { ...pastSchedule, startsAtLocal: "2000-05-18T19:00" },
        locationOverride: { venue: "Old Hall", address: "Göteborg" },
      }),
    ),
  ).toMatchObject({ venue: "Old Hall", bookingState: "closed", started: true });

  const request = async (endpoint: "bookings" | "checkout", payment: "door" | "online") =>
    app.request(`/api/performances/${historical.id}/${endpoint}`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
      body: JSON.stringify({
        name: "Test Booking contact",
        email: "guest@example.test",
        quote: ordinaryQuote(),
        payment,
        deliveryLocale: "en",
      }),
    });
  await expectError(await request("bookings", "door"), 409, "BOOKING_CLOSED");
  await expectError(await request("bookings", "online"), 409, "BOOKING_CLOSED");
  await expectError(await request("checkout", "online"), 409, "BOOKING_CLOSED");

  expect(await db.select().from(bookings).where(eq(bookings.performanceId, historical.id))).toEqual(
    [],
  );
  expect(
    await db.select().from(onlineCheckouts).where(eq(onlineCheckouts.performanceId, historical.id)),
  ).toEqual([]);
  expect(await db.select().from(tickets)).toEqual(previousTickets);
  expect(await db.select().from(ticketDeliveries)).toEqual(previousDeliveries);

  // Batch publication works for a past Performance alongside a future Performance.
  const past = organizerPerformance.parse(
    await (
      await addPerformance(event.id, {
        schedule: { ...pastSchedule, startsAtLocal: "2000-05-19T19:00" },
      })
    ).json(),
  );
  const future = organizerPerformance.parse(await (await addPerformance(event.id)).json());
  const published = await updatedEvent(
    await send("POST", `${staffEvents}/${event.id}/publish`, {
      performanceIds: [past.id, future.id],
    }),
  );
  expect(published.performances).toMatchObject([
    { id: historical.id, status: "published", bookingState: "closed", started: true },
    { id: past.id, status: "published", bookingState: "closed", started: true },
    { id: future.id, status: "published", bookingState: "open", started: false },
  ]);
});

test("a capacity edit waits for the Performance lock and counts a newly committed Ticket", async () => {
  const { db } = database;
  const { event, performance: show } = await newShow(
    { slug: "competing-reservation" },
    { capacity: 1 },
  );
  await updated(await action(show.id, "publish"));
  let editResponse: ReturnType<typeof editPerformance> | undefined;

  await db.transaction(async (tx) => {
    const locked = await lockPerformance(tx, show.id);
    expect(locked?.id).toBe(show.id);
    const [holder] = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
    const [booking] = await tx
      .insert(bookings)
      .values({
        performanceId: show.id,
        reference: "competing-booking",
        bookerName: "Test Booking contact",
        bookerEmail: "guest@example.test",
        lines: [ordinaryLine(1, event.priceClasses[0]!.onlinePriceMinor)],
        currency: event.currency!,
      })
      .returning();
    if (!holder || !booking) throw new Error("Missing reservation fixture");
    await tx.insert(tickets).values({
      bookingId: booking.id,
      scanCode: "competing-ticket",
      priceClassName: "Ordinary",
      number: 1,
    });

    editResponse = editPerformance(show.id, { capacity: 0 });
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
    throw new Error("The capacity edit never waited for the Performance row lock");
  });

  if (!editResponse) throw new Error("Missing capacity edit response");
  await expectError(await editResponse, 409, "PERFORMANCE_CAPACITY_BELOW_RESERVED");
  const detail = await updatedEvent(
    await app.request(`${staffEvents}/${event.id}`, { headers: organizerAuth }),
  );
  expect(detail.performances).toMatchObject([{ capacity: 1, reservedTicketCount: 1 }]);
});

test("publishes selected Performances together and shares prices while availability stays independent", async () => {
  now = new Date(currentTime);
  const { event, performance: first } = await newShow({ slug: "three-evenings" });
  const createSibling = async (day: number) => {
    const response = await addPerformance(event.id, {
      capacity: 10,
      locationOverride: { venue: "Second hall", address: "Vasagatan 2, Göteborg" },
      schedule: { ...performanceInput.schedule, startsAtLocal: `2027-04-0${day}T19:00` },
    });
    expect(response.status).toBe(201);
    return organizerPerformance.parse(await response.json());
  };
  const second = await createSibling(3);
  const third = await createSibling(4);
  const path = "/api/events/three-evenings";
  const batch = (performanceIds: string[]) =>
    send("POST", `${staffEvents}/${event.id}/publish`, { performanceIds });

  expect((await app.request(path)).status).toBe(404);
  await expectError(await batch([first.id, assignedPerformanceId]), 400, "INVALID_REQUEST");
  expect((await app.request(path)).status).toBe(404);
  const published = await updatedEvent(await batch([first.id, second.id]));
  expect(published.performances.map(({ status }) => status)).toEqual([
    "published",
    "published",
    "draft",
  ]);
  const list = await (await app.request("/api/events")).json();
  expect(list.filter(({ slug }: { slug: string }) => slug === event.slug)).toMatchObject([
    { upcomingCount: 2 },
  ]);

  await updatedEvent(await editEvent(event.id, { priceClasses: [ordinaryPrice(15000)] }));
  await updated(await action(first.id, "pause"));
  const guestEvent = await (await app.request(path)).json();
  expect(guestEvent.priceClasses).toEqual([ordinaryPrice(15000)]);
  expect(guestEvent.performances).toMatchObject([
    { id: first.id, bookingState: "closed" },
    { id: second.id, bookingState: "open" },
  ]);
  expect(guestEvent.performances).toHaveLength(2);
  expect(third.status).toBe("draft");

  now = new Date("2027-04-03T09:00:00Z");
  const overnight = await (await app.request(path)).json();
  expect(overnight.performances.map(({ started }: { started: boolean }) => started)).toEqual([
    true,
    false,
  ]);
  await updated(await action(first.id, "unpublish"));
  await updated(await action(second.id, "unpublish"));
  expect((await app.request(path)).status).toBe(404);
  now = new Date(currentTime);
});

test("a Performance takes its Event's Location unless it overrides both venue and address", async () => {
  const { event, performance: own } = await newShow({ slug: "located-concert" });
  expect(own).toMatchObject({
    locationOverride: null,
    venue: "Concert Hall",
    address: "Götaplatsen 8, Göteborg",
  });
  const elsewhere = { venue: "Vasaaulan", address: "Hörsalsvägen 1, Göteborg" };
  const created = await addPerformance(event.id, {
    locationOverride: elsewhere,
    schedule: { ...performanceInput.schedule, startsAtLocal: "2027-04-03T19:00" },
  });
  expect(created.status).toBe(201);
  const away = organizerPerformance.parse(await created.json());
  expect(away).toMatchObject({ locationOverride: elsewhere, ...elsewhere });

  await updatedEvent(
    await send("POST", `${staffEvents}/${event.id}/publish`, {
      performanceIds: [own.id, away.id],
    }),
  );
  const moved = await updatedEvent(
    await editEvent(event.id, { venue: "Stora salen", address: "Sven Hultins gata 6, Göteborg" }),
  );
  expect(moved).toMatchObject({ venue: "Stora salen", address: "Sven Hultins gata 6, Göteborg" });
  expect(moved.performances).toMatchObject([
    { id: own.id, venue: "Stora salen", address: "Sven Hultins gata 6, Göteborg" },
    { id: away.id, ...elsewhere },
  ]);
  const guestEvent = await (await app.request("/api/events/located-concert")).json();
  expect(guestEvent.performances).toMatchObject([
    { id: own.id, venue: "Stora salen", address: "Sven Hultins gata 6, Göteborg" },
    { id: away.id, ...elsewhere },
  ]);

  const returned = await updated(await editPerformance(away.id, { locationOverride: null }));
  expect(returned).toMatchObject({
    locationOverride: null,
    venue: "Stora salen",
    address: "Sven Hultins gata 6, Göteborg",
  });
});

test("directions follow their own Location and can change after a Booking", async () => {
  const { event, performance: own } = await newShow({
    slug: "directed-concert",
    directions: "  Take the stairs by the fountain.  ",
  });
  expect(own.directions).toBe("Take the stairs by the fountain.");
  const elsewhere = { venue: "Vasaaulan", address: "Hörsalsvägen 1, Göteborg" };
  const away = organizerPerformance.parse(
    await (
      await addPerformance(event.id, {
        locationOverride: elsewhere,
        schedule: { ...performanceInput.schedule, startsAtLocal: "2027-04-03T19:00" },
      })
    ).json(),
  );
  // The Event's directions lead somewhere else.
  expect(away.directions).toBeNull();

  await updated(await action(away.id, "publish"));
  const [booking] = await database.db
    .insert(bookings)
    .values({
      performanceId: away.id,
      reference: "directed-booking",
      bookerName: "Test Booking contact",
      bookerEmail: "guest@example.test",
      lines: [ordinaryLine(1, event.priceClasses[0]!.onlinePriceMinor)],
      currency: event.currency!,
    })
    .returning();
  await database.db.insert(tickets).values({
    bookingId: booking!.id,
    scanCode: "directed-ticket",
    priceClassName: "Ordinary",
    number: 1,
  });
  await expectError(
    await editPerformance(away.id, { locationOverride: { ...elsewhere, venue: "Kårhuset" } }),
    409,
    "PERFORMANCE_LOCKED",
  );
  const directed = await updated(
    await editPerformance(away.id, {
      locationOverride: { ...elsewhere, directions: "Use the east door." },
    }),
  );
  expect(directed.locationOverride).toEqual({ ...elsewhere, directions: "Use the east door." });
  // A client that doesn't know about directions leaves them alone.
  const resaved = await updated(await editPerformance(away.id, { locationOverride: elsewhere }));
  expect(resaved.directions).toBe("Use the east door.");
  const guestEvent = await (await app.request("/api/events/directed-concert")).json();
  expect(guestEvent.performances).toMatchObject([{ directions: "Use the east door." }]);

  const retitled = await updatedEvent(await editEvent(event.id, { title: "New title" }));
  expect(retitled.directions).toBe("Take the stairs by the fountain.");
  const moved = await updatedEvent(await editEvent(event.id, { venue: "Stora salen" }));
  expect(moved.directions).toBeNull();
});

test("publishing needs the Event's Location and an override needs both fields", async () => {
  const { event, performance } = await newShow({
    slug: "unplaced-concert",
    venue: "",
    address: "",
  });
  await expectError(await action(performance.id, "publish"), 409, "EVENT_LOCATION_REQUIRED");
  await expectError(
    await send("POST", `${staffEvents}/${event.id}/publish`, { performanceIds: [performance.id] }),
    409,
    "EVENT_LOCATION_REQUIRED",
  );
  await updatedEvent(await editEvent(event.id, { venue: "Concert Hall" }));
  await expectError(await action(performance.id, "publish"), 409, "EVENT_LOCATION_REQUIRED");

  for (const locationOverride of [
    { venue: "Vasaaulan", address: "" },
    { venue: " ", address: "Hörsalsvägen 1, Göteborg" },
    { venue: "Vasaaulan" },
  ]) {
    await expectError(
      await send("PATCH", `${staffPerformances}/${performance.id}`, { locationOverride }),
      400,
      "INVALID_REQUEST",
    );
    await expectError(
      await send("POST", `${staffEvents}/${event.id}/performances`, {
        ...performanceInput,
        locationOverride,
      }),
      400,
      "INVALID_REQUEST",
    );
  }

  await updatedEvent(await editEvent(event.id, { address: "Götaplatsen 8, Göteborg" }));
  await updated(await action(performance.id, "publish"));
  await expectError(await editEvent(event.id, { venue: " " }), 409, "EVENT_LOCATION_REQUIRED");
});

test("an Organizer names any combination of performing Subchoirs, and guests see them in the website's order", async () => {
  const none = await newEvent({ slug: "subchoir-concert" });
  expect(none.subchoirs).toEqual([]);

  const all = await updatedEvent(await editEvent(none.id, { subchoirs: ["kk", "dk", "mk", "kk"] }));
  expect(all.subchoirs).toEqual(["mk", "dk", "kk"]);

  const show = await addPerformance(none.id);
  const { id } = organizerPerformance.parse(await show.json());
  await updated(await action(id, "publish"));
  const guest = await app.request("/api/events/subchoir-concert");
  expect((await guest.json()).subchoirs).toEqual(["mk", "dk", "kk"]);

  const chamber = await updatedEvent(await editEvent(none.id, { subchoirs: ["kk"] }));
  expect(chamber.subchoirs).toEqual(["kk"]);
  const cleared = await updatedEvent(await editEvent(none.id, { subchoirs: [] }));
  expect(cleared.subchoirs).toEqual([]);

  await expectError(
    await editEvent(none.id, { subchoirs: ["choir" as "kk"] }),
    400,
    "INVALID_REQUEST",
  );
});
