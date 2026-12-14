import {
  type EventWithPerformanceInput,
  insertEventWithPerformance,
} from "~/features/events/performance";
import { ordinaryPrice, ordinaryQuote } from "../../support/pricing-fixtures";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { createApp } from "~/app";
import type { Database } from "~/db/client";
import { publicBookingConfirmation } from "~/features/bookings/public-contracts";
import { createPublicBooking } from "~/features/bookings/public-service";
import { bookings, tickets } from "~/features/bookings/tables";
import { publicEvent } from "~/features/events/contracts";
import { createOrganizerEvents } from "~/features/events/organizer-service";
import { lockPerformance } from "~/features/events/reservations";
import { findPublicEvent } from "~/features/events/service";
import { ticketDeliveries } from "~/features/ticket-delivery/tables";
import { createTestDatabase } from "../../support/test-db";

const now = new Date("2027-02-12T12:00:00Z");
const startsAt = new Date("2027-02-12T18:00:00Z");
const quote = ordinaryQuote();
const guest = { name: "  Ada Lind  ", email: "  Ada@example.com  ", payment: "door", quote };

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let firstConnection: ReturnType<typeof database.connect>;
let secondConnection: ReturnType<typeof database.connect>;

beforeAll(async () => {
  database = await createTestDatabase();
  firstConnection = database.connect();
  secondConnection = database.connect();
}, 30_000);

afterAll(async () => {
  try {
    await Promise.all([firstConnection?.close(), secondConnection?.close()]);
  } finally {
    await database?.close();
  }
});

function appFor(db: Database, clock: () => Date = () => now) {
  return createApp({
    events: {
      list: async () => [],
      get: (slug, origin) => findPublicEvent(db, { slug }, { origin, now: clock() }),
    },
    reserveBooking: createPublicBooking(db, clock),
  });
}

async function seedEvent(slug: string, overrides: Partial<EventWithPerformanceInput> = {}) {
  const event = await insertEventWithPerformance(database.db, {
    slug,
    title: "Vårkonsert",
    summary: "Sånger om våren",
    body: "Kören sjunger vårsånger.",
    venue: "Concert Hall",
    address: "Götaplatsen 8, Göteborg",
    capacity: 10,
    startsAt,
    timeZone: "Europe/Stockholm",
    status: "published",
    firstPublishedAt: now,
    priceClasses: [ordinaryPrice()],
    allowReservations: true,
    currency: quote.currency,
    ...overrides,
  });
  if (!event) throw new Error("Missing Event fixture");
  return event;
}

async function post(
  app: ReturnType<typeof appFor>,
  performanceId: string,
  input: unknown = guest,
  key: string | null = randomUUID(),
) {
  const headers = new Headers({ "content-type": "application/json" });
  if (key !== null) headers.set("Idempotency-Key", key);
  const response = await app.request(`/api/performances/${performanceId}/bookings`, {
    method: "POST",
    headers,
    body: JSON.stringify(input),
  });
  expect(response.headers.get("cache-control")).toBe("no-store");
  return { status: response.status, body: await response.json() };
}

async function get(app: ReturnType<typeof appFor>, slug: string, locale = "sv") {
  const response = await app.request(`/api/events/${slug}`, {
    headers: { "accept-language": locale },
  });
  expect(response.status).toBe(200);
  const { performances, ...event } = publicEvent.parse(await response.json());
  return { ...event, ...performances[0]! };
}

async function storedReservation(eventId: string) {
  const { db } = database;
  const storedBookings = await db
    .select()
    .from(bookings)
    .where(eq(bookings.performanceId, eventId));
  const storedTickets = await db
    .select({
      number: tickets.number,
      scanCode: tickets.scanCode,
      priceClassName: tickets.priceClassName,
    })
    .from(tickets)
    .innerJoin(bookings, eq(bookings.id, tickets.bookingId))
    .where(eq(bookings.performanceId, eventId))
    .orderBy(tickets.number);
  const storedDeliveries = await db
    .select({
      bookingId: ticketDeliveries.bookingId,
      kind: ticketDeliveries.kind,
      status: ticketDeliveries.status,
    })
    .from(ticketDeliveries)
    .innerJoin(bookings, eq(bookings.id, ticketDeliveries.bookingId))
    .where(eq(bookings.performanceId, eventId));
  return { storedBookings, storedTickets, storedDeliveries };
}

async function waitForEventLockRequests(expected: number) {
  const deadline = performance.now() + 2_000;
  do {
    const [activity] = await database.db.execute<{ waiting: number }>(sql`
      select count(*)::int as waiting from pg_stat_activity
      where datname = current_database()
        and wait_event_type = 'Lock'
        and query like '%for update%'
    `);
    if (activity?.waiting === expected) return;
    await Bun.sleep(10);
  } while (performance.now() < deadline);
  throw new Error(`Expected ${expected} requests waiting for the Event row lock`);
}

async function whileHoldingEventLock<Requests>(id: string, enqueue: () => Promise<Requests>) {
  return database.db.transaction(async (tx) => {
    if (!(await lockPerformance(tx, id))) throw new Error("Missing Performance to lock");
    return enqueue();
  });
}

test("publishes shared Event copy and all four availability states without exposing inventory", async () => {
  const event = await seedEvent("public-states", {
    capacity: 1,
    bookingOpensAt: now,
    bookingClosesAt: new Date("2027-02-12T16:00:00Z"),
  });
  let instant = new Date(now.getTime() - 1);
  const app = appFor(firstConnection.db, () => instant);
  const swedish = await get(app, event.event.slug);
  expect(swedish).toMatchObject({
    title: event.event.title,
    summary: event.event.summary,
    body: event.event.body,
    bookingState: "not_yet_open",
  });
  expect(await get(app, event.event.slug, "en")).toEqual(swedish);
  expect(await post(app, event.id)).toEqual({
    status: 409,
    body: { code: "BOOKING_NOT_YET_OPEN", bookingOpensAt: now.toISOString() },
  });
  const organizer = createOrganizerEvents(secondConnection.db, { clock: () => instant });
  expect(await organizer.transition(event.id, "pause")).toHaveProperty("performance");
  expect((await get(app, event.event.slug)).bookingState).toBe("closed");
  expect(await post(app, event.id)).toEqual({ status: 409, body: { code: "BOOKING_CLOSED" } });
  expect(await organizer.transition(event.id, "resume")).toHaveProperty("performance");

  instant = now;
  expect((await get(app, event.event.slug)).bookingState).toBe("open");
  expect((await post(app, event.id)).status).toBe(201);
  expect((await get(app, event.event.slug)).bookingState).toBe("sold_out");
  expect(await post(app, event.id, { ...guest, quote: ordinaryQuote(1, 0) })).toEqual({
    status: 409,
    body: { code: "SOLD_OUT" },
  });

  instant = event.bookingClosesAt!;
  expect((await get(app, event.event.slug)).bookingState).toBe("closed");
  expect(await post(app, event.id)).toEqual({ status: 409, body: { code: "BOOKING_CLOSED" } });
});

test("validates request inputs and hides missing or draft Events", async () => {
  const event = await seedEvent("validation");
  const draft = await seedEvent("private-booking-event", {
    status: "draft",
    firstPublishedAt: null,
  });
  const app = appFor(firstConnection.db);
  for (const [input, key] of [
    [guest, null],
    [guest, "bad-key"],
    [{ ...guest, quote: ordinaryQuote(0) }, randomUUID()],
    [{ ...guest, quote: ordinaryQuote(11) }, randomUUID()],
    [{ ...guest, quote: ordinaryQuote(1.5) }, randomUUID()],
    [
      { ...guest, quote: { ...quote, lines: [{ ...quote.lines[0], quantity: "1" }] } },
      randomUUID(),
    ],
    [{ ...guest, name: "  " }, randomUUID()],
    [{ ...guest, email: "not an email" }, randomUUID()],
    [{ ...guest, quote: ordinaryQuote(1, -1) }, randomUUID()],
    [{ ...guest, quote: ordinaryQuote(1, 1.5) }, randomUUID()],
    [{ ...guest, quote: { ...quote, currency: "sek" } }, randomUUID()],
    [{ ...guest, deliveryLocale: "de" }, randomUUID()],
  ] as const) {
    expect(await post(app, event.id, input, key)).toEqual({
      status: 400,
      body: { code: "INVALID_REQUEST" },
    });
  }
  const malformed = await app.request(`/api/performances/${event.id}/bookings`, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
    body: "{",
  });
  expect(malformed.status).toBe(400);
  expect(malformed.headers.get("cache-control")).toBe("no-store");
  expect(await malformed.json()).toEqual({ code: "INVALID_REQUEST" });

  for (const id of [draft.id, randomUUID()]) {
    expect(await post(app, id)).toEqual({ status: 404, body: { code: "PERFORMANCE_NOT_FOUND" } });
  }
  expect((await storedReservation(event.id)).storedBookings).toHaveLength(0);
});

test("checks capacity before presenting a stale quote and requires the accepted current quote", async () => {
  const event = await seedEvent("stale-quote", { capacity: 3 });
  const app = appFor(firstConnection.db);
  const stale = { ...guest, quote: ordinaryQuote(2, 8000, "EUR") };

  expect(await post(app, event.id, { ...stale, quote: ordinaryQuote(4) })).toEqual({
    status: 409,
    body: { code: "INSUFFICIENT_CAPACITY" },
  });
  const changed = {
    code: "PRICE_CHANGED",
    currency: "SEK",
    priceClasses: event.event.priceClasses,
    allowReservations: true,
  };
  for (const input of [stale, { ...stale, quote: ordinaryQuote(2, 12500, "EUR") }]) {
    expect(await post(app, event.id, input)).toEqual({ status: 409, body: changed });
  }
  expect((await storedReservation(event.id)).storedBookings).toHaveLength(0);

  const result = await post(app, event.id, {
    ...stale,
    quote: ordinaryQuote(2),
    deliveryLocale: "en",
  });
  expect(result.status).toBe(201);
  const receipt = publicBookingConfirmation.parse(result.body);
  expect(receipt.bookingReference).toMatch(/^[2-9A-HJ-NP-Z]{10}$/);
  expect(receipt).toEqual({
    bookingReference: expect.any(String),
    ticketCount: 2,
    ...ordinaryQuote(2),
    totalDueMinor: 25000,
    paymentState: "due",
    email: "Ada@example.com",
    event: { slug: event.event.slug, title: event.event.title },
    performance: {
      id: event.id,
      startsAt: startsAt.toISOString(),
      timeZone: event.timeZone,
      venue: "Concert Hall",
      address: "Götaplatsen 8, Göteborg",
    },
  });
  const { storedBookings, storedTickets, storedDeliveries } = await storedReservation(event.id);
  expect(storedBookings).toHaveLength(1);
  const [storedBooking] = storedBookings;
  if (!storedBooking) throw new Error("Missing committed Booking");
  expect(storedBooking).toMatchObject({
    reference: receipt.bookingReference,
    bookerName: "Ada Lind",
    bookerEmail: receipt.email,
    deliveryLocale: "en",
    ...ordinaryQuote(2),
  });
  expect(storedTickets.map(({ number }) => number)).toEqual([1, 2]);
  expect(new Set(storedTickets.map(({ scanCode }) => scanCode)).size).toBe(2);
  expect(storedDeliveries).toEqual([
    { bookingId: storedBooking.id, kind: "initial", status: "queued" },
  ]);
});

test("replays the original receipt after price changes and close, and scopes the key to the Event", async () => {
  const event = await seedEvent("original-receipt", {
    priceClasses: [ordinaryPrice(0)],
    allowReservations: false,
    capacity: 10,
  });
  const other = await seedEvent("scoped-key");
  const key = randomUUID();
  let instant = now;
  const app = appFor(firstConnection.db, () => instant);
  const input = { ...guest, payment: "online", quote: ordinaryQuote(10, 0) };
  const original = await post(app, event.id, input, key);
  expect(original.status).toBe(201);
  expect(publicBookingConfirmation.parse(original.body)).toMatchObject({
    ticketCount: 10,
    totalDueMinor: 0,
  });
  const originalTickets = (await storedReservation(event.id)).storedTickets;

  const organizer = createOrganizerEvents(secondConnection.db, { clock: () => instant });
  expect(
    await organizer.update(event.eventId, { priceClasses: [ordinaryPrice(25000)] }),
  ).toHaveProperty("event");
  instant = startsAt;
  expect(
    await post(
      app,
      event.id,
      { ...input, deliveryLocale: "sv", name: "Ada Lind", email: "Ada@example.com" },
      key.toUpperCase(),
    ),
  ).toEqual({ status: 200, body: original.body });
  for (const changed of [
    { ...input, name: "Another contact" },
    { ...input, email: "other@example.com" },
    { ...input, quote: ordinaryQuote(9, 0) },
    { ...input, quote: ordinaryQuote(10, 25000) },
    { ...input, quote: { ...input.quote, currency: "EUR" } },
    { ...input, deliveryLocale: "en" },
  ]) {
    expect(await post(app, event.id, changed, key)).toEqual({
      status: 409,
      body: { code: "IDEMPOTENCY_CONFLICT" },
    });
  }
  expect(await post(app, event.id, input)).toEqual({
    status: 409,
    body: { code: "BOOKING_CLOSED" },
  });

  instant = now;
  const second = await post(app, other.id, guest, key);
  expect(second.status).toBe(201);
  expect(second.body.bookingReference).not.toBe(original.body.bookingReference);
  const { storedBookings, storedTickets, storedDeliveries } = await storedReservation(event.id);
  expect(storedBookings).toHaveLength(1);
  expect(storedBookings[0]).toMatchObject({
    idempotencyKey: key,
    deliveryLocale: "sv",
    lines: ordinaryQuote(10, 0).lines,
  });
  expect(storedTickets).toHaveLength(10);
  expect(storedTickets).toEqual(originalTickets);
  expect(storedDeliveries).toHaveLength(1);
});

test.each([
  { sameKey: false, expectedStatus: 409 },
  { sameKey: true, expectedStatus: 200 },
])(
  "serializes concurrent submissions with sameKey=$sameKey",
  async ({ sameKey, expectedStatus }) => {
    const event = await seedEvent(sameKey ? "simultaneous-retry" : "last-place", { capacity: 1 });
    const key = randomUUID();
    const firstApp = appFor(firstConnection.db);
    const secondApp = appFor(secondConnection.db);
    const attempts = await whileHoldingEventLock(event.id, async () => {
      const first = post(firstApp, event.id, guest, key);
      const second = post(secondApp, event.id, guest, sameKey ? key : randomUUID());
      await waitForEventLockRequests(2);
      return [first, second];
    });
    const results = await Promise.all(attempts);
    const booked = results.find(({ status }) => status === 201);
    const other = results.find(({ status }) => status === expectedStatus);
    expect(booked).toBeDefined();
    expect(other).toEqual({
      status: expectedStatus,
      body: sameKey ? booked?.body : { code: "SOLD_OUT" },
    });
    const { storedBookings, storedTickets, storedDeliveries } = await storedReservation(event.id);
    expect(storedBookings).toHaveLength(1);
    expect(storedTickets).toHaveLength(1);
    expect(storedDeliveries).toHaveLength(1);
  },
);

test("an Organizer pause takes effect before a waiting Booking can reserve", async () => {
  const event = await seedEvent("pause-race");
  const app = appFor(firstConnection.db);
  const organizer = createOrganizerEvents(secondConnection.db, { clock: () => now });
  const { pause, booking } = await whileHoldingEventLock(event.id, async () => {
    const pause = organizer.transition(event.id, "pause");
    await waitForEventLockRequests(1);
    const booking = post(app, event.id);
    await waitForEventLockRequests(2);
    return { pause, booking };
  });
  expect(await pause).toMatchObject({ performance: { bookingsPaused: true } });
  expect(await booking).toEqual({ status: 409, body: { code: "BOOKING_CLOSED" } });
  expect((await get(app, event.event.slug)).bookingState).toBe("closed");
  expect((await storedReservation(event.id)).storedBookings).toHaveLength(0);
});

test("a waiting capacity reduction observes the Tickets from a concurrent reservation", async () => {
  const event = await seedEvent("capacity-race", { capacity: 1 });
  const app = appFor(firstConnection.db);
  const organizer = createOrganizerEvents(secondConnection.db, { clock: () => now });
  const { booking, change } = await whileHoldingEventLock(event.id, async () => {
    const booking = post(app, event.id);
    await waitForEventLockRequests(1);
    const change = organizer.updatePerformance(event.id, { capacity: 0 });
    await waitForEventLockRequests(2);
    return { booking, change };
  });
  expect(await booking).toMatchObject({ status: 201 });
  expect(await change).toEqual({ status: 409, code: "PERFORMANCE_CAPACITY_BELOW_RESERVED" });
  expect((await storedReservation(event.id)).storedTickets).toHaveLength(1);
});

test("checks the cutoff after waiting for the Event lock", async () => {
  const event = await seedEvent("cutoff-race", {
    bookingClosesAt: new Date(now.getTime() + 1),
  });
  let instant = now;
  const app = appFor(firstConnection.db, () => instant);
  const { booking } = await whileHoldingEventLock(event.id, async () => {
    const booking = post(app, event.id);
    await waitForEventLockRequests(1);
    instant = event.bookingClosesAt!;
    return { booking };
  });
  expect(await booking).toEqual({ status: 409, body: { code: "BOOKING_CLOSED" } });
  expect((await storedReservation(event.id)).storedBookings).toHaveLength(0);
});

test("rolls back the Booking, Tickets, delivery and key when a failure follows the inserts", async () => {
  const event = await seedEvent("partial-insert-failure");
  const app = appFor(firstConnection.db);
  const key = randomUUID();
  const input = { ...guest, quote: ordinaryQuote(2) };
  const deliveryCount = await database.db.$count(ticketDeliveries);
  await database.db.execute(sql`
    create function fail_booking_delivery() returns trigger language plpgsql as $$
    begin
      raise exception 'forced failure after creating the initial delivery';
    end
    $$
  `);
  await database.db.execute(sql`
    create trigger fail_booking_delivery after insert on ticket_deliveries
    for each row execute function fail_booking_delivery()
  `);
  try {
    expect(await post(app, event.id, input, key)).toEqual({
      status: 500,
      body: { code: "INTERNAL_ERROR" },
    });
    expect(await storedReservation(event.id)).toEqual({
      storedBookings: [],
      storedTickets: [],
      storedDeliveries: [],
    });
    expect(await database.db.$count(ticketDeliveries)).toBe(deliveryCount);
  } finally {
    await database.db.execute(sql`drop trigger fail_booking_delivery on ticket_deliveries`);
    await database.db.execute(sql`drop function fail_booking_delivery()`);
  }

  expect((await post(app, event.id, input, key)).status).toBe(201);
  const { storedBookings, storedTickets, storedDeliveries } = await storedReservation(event.id);
  expect(storedBookings).toHaveLength(1);
  expect(storedTickets).toHaveLength(2);
  expect(storedDeliveries).toHaveLength(1);
});

test("requires reservation opt-in and applies each class's door price", async () => {
  const ordinary = { ...ordinaryPrice(), doorPriceMinor: 15000 };
  const children = {
    ...ordinaryPrice(0),
    id: randomUUID(),
    name: "Children",
    doorPriceMinor: 3000,
  };
  const event = await seedEvent("door-opt-in", {
    priceClasses: [ordinary, children],
    allowReservations: false,
    capacity: 2,
  });
  const app = appFor(firstConnection.db);
  const lines = [
    { ...quote.lines[0]!, unitPriceMinor: 15000 },
    { classId: children.id, name: children.name, unitPriceMinor: 3000, quantity: 1 },
  ];
  const request = { ...guest, quote: { ...quote, lines } };
  expect(await post(app, event.id, request)).toMatchObject({
    status: 409,
    body: { allowReservations: false },
  });
  const organizer = createOrganizerEvents(secondConnection.db, { clock: () => now });
  expect(await organizer.update(event.eventId, { allowReservations: true })).toHaveProperty(
    "event",
  );
  const booked = await post(app, event.id, request);
  expect(booked).toMatchObject({
    status: 201,
    body: { paymentState: "due", totalDueMinor: 18000, lines },
  });
  const { storedTickets } = await storedReservation(event.id);
  expect(storedTickets.map((ticket) => ticket.priceClassName)).toEqual(["Ordinary", "Children"]);
  expect(await post(app, event.id, request)).toMatchObject({
    status: 409,
    body: { code: "SOLD_OUT" },
  });
});
