import {
  type EventWithPerformanceInput,
  insertEventWithPerformance,
} from "~/features/events/performance";
import { ordinaryPrice, ordinaryLine } from "../../support/pricing-fixtures";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { and, eq, isNull, sql } from "drizzle-orm";
import { createApp } from "~/app";
import { createLocalSignIn, seedLocalStaff } from "~/auth/local-staff";
import { createStaffResolver, issueStaffSession } from "~/auth/sessions";
import { staffActors, staffEventGrants, staffPerformanceAssignments } from "~/auth/tables";
import type { Database } from "~/db/client";
import { createPublicBooking } from "~/features/bookings/public-service";
import { bookings, tickets } from "~/features/bookings/tables";
import { createDoorCommands } from "~/features/door/commands";
import { createDoorLookup } from "~/features/door/lookup";
import { doorCommandReceipts, ticketCheckIns } from "~/features/door/tables";
import { createOrganizerEvents } from "~/features/events/organizer-service";
import { events, performances } from "~/features/events/tables";
import { createTicketDeliveries } from "~/features/ticket-delivery/staff-service";
import { ticketDeliveries } from "~/features/ticket-delivery/tables";
import { createTestDatabase } from "../../support/test-db";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let otherConnection: ReturnType<typeof database.connect>;
let app: ReturnType<typeof createApp>;
let otherApp: ReturnType<typeof createApp>;
let now = new Date("2027-12-04T12:00:00Z");
const clock = () => now;

const ids = {} as {
  concert: string;
  matinee: string;
  freeEvent: string;
  draft: string;
  organizer: string;
  door: string;
  matineeDoor: string;
};
const auth = {} as Record<"organizer" | "door" | "matineeDoor", Record<string, string>>;

function appFor(db: Database) {
  return createApp({
    reserveBooking: createPublicBooking(db, clock),
    organizerEvents: createOrganizerEvents(db, { clock }),
    door: { lookup: createDoorLookup(db, clock), commands: createDoorCommands(db, clock) },
    resolveStaffActor: createStaffResolver(db),
    localSignIn: createLocalSignIn(db),
  });
}

async function insertEvent(values: Partial<EventWithPerformanceInput> & { slug: string }) {
  const event = await insertEventWithPerformance(database.db, {
    title: values.slug,
    summary: "A choral performance.",
    body: "An evening of choral music.",
    venue: "Konserthuset",
    address: "Götaplatsen 8, Göteborg",
    capacity: 200,
    startsAt: new Date("2027-12-04T18:00:00Z"),
    timeZone: "Europe/Stockholm",
    status: "published",
    firstPublishedAt: new Date("2027-01-01T00:00:00Z"),
    bookingClosesAt: null,
    priceClasses: [ordinaryPrice(15000)],
    currency: "SEK",
    ...values,
  });
  return event!.id;
}

async function signIn(role: "organizer" | "door") {
  const response = await app.request("/api/staff/dev/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ role, transport: "bearer" }),
  });
  const { token } = await response.json();
  return { authorization: `Bearer ${token}` };
}

beforeAll(async () => {
  database = await createTestDatabase();
  otherConnection = database.connect();
  ids.concert = await insertEvent({ slug: "winter-concert", title: "Vinterkonsert" });
  ids.matinee = await insertEvent({
    slug: "winter-matinee",
    title: "Secret matinee",
    locationOverride: { venue: "Hidden Hall", address: "Gömda gatan 5, Göteborg" },
    startsAt: new Date("2027-12-05T13:00:00Z"),
  });
  ids.freeEvent = await insertEvent({
    slug: "open-rehearsal",
    priceClasses: [ordinaryPrice(0)],
    startsAt: new Date("2027-12-06T18:00:00Z"),
  });
  await insertEvent({ slug: "last-spring", startsAt: new Date("2027-05-01T18:00:00Z") });
  ids.draft = await insertEvent({ slug: "draft-show", status: "draft", firstPublishedAt: null });
  await seedLocalStaff(database.db);

  const actors = await database.db.select().from(staffActors);
  ids.organizer = actors.find(({ role }) => role === "organizer")!.id;
  ids.door = actors.find(({ role }) => role === "door")!.id;
  const [matineeDoor] = await database.db
    .insert(staffActors)
    .values({ providerIssuer: "test", providerSubject: "matinee-door", role: "door" })
    .returning();
  ids.matineeDoor = matineeDoor!.id;
  const [matinee] = await database.db
    .select({ eventId: performances.eventId })
    .from(performances)
    .where(eq(performances.id, ids.matinee));
  const [grant] = await database.db
    .insert(staffEventGrants)
    .values({ actorId: ids.matineeDoor, eventId: matinee!.eventId })
    .returning();
  await database.db
    .insert(staffPerformanceAssignments)
    .values({ grantId: grant!.id, performanceId: ids.matinee });

  app = appFor(database.db);
  otherApp = appFor(otherConnection.db);
  auth.organizer = await signIn("organizer");
  auth.door = await signIn("door");
  const token = await issueStaffSession(database.db, {
    actorId: ids.matineeDoor,
    grantId: grant!.id,
    expiresAt: new Date(Date.now() + 3_600_000),
  });
  auth.matineeDoor = { authorization: `Bearer ${token}` };
}, 30_000);

afterAll(async () => {
  try {
    await otherConnection?.close();
  } finally {
    await database?.close();
  }
});

let bookingCount = 0;

/** Insert a Booking with its Tickets directly, as the public booking command would. */
async function book(eventId: string, quantity: number, name = `Guest ${++bookingCount}`) {
  const [event] = await database.db
    .select({ priceClasses: events.priceClasses, currency: events.currency })
    .from(performances)
    .innerJoin(events, eq(performances.eventId, events.id))
    .where(eq(performances.id, eventId));
  const [booking] = await database.db
    .insert(bookings)
    .values({
      performanceId: eventId,
      reference: `REF${String(++bookingCount).padStart(7, "0")}`,
      bookerName: name,
      bookerEmail: `guest-${bookingCount}@example.com`,
      lines: [ordinaryLine(quantity, event!.priceClasses[0]!.onlinePriceMinor)],
      currency: event!.currency!,
    })
    .returning();
  const issued = await database.db
    .insert(tickets)
    .values(
      Array.from({ length: quantity }, (_, index) => ({
        bookingId: booking!.id,
        number: index + 1,
        scanCode: randomUUID(),
        priceClassName: "Ordinary",
      })),
    )
    .returning();
  return { booking: booking!, tickets: issued.sort((a, b) => a.number - b.number) };
}

interface CallOptions {
  headers?: Record<string, string>;
  body?: unknown;
  key?: string;
  target?: ReturnType<typeof createApp>;
}

async function call(
  method: string,
  path: string,
  { headers = auth.door, body, key, target = app }: CallOptions = {},
) {
  const response = await target.request(path, {
    method,
    headers: {
      ...headers,
      ...(body !== undefined && { "content-type": "application/json" }),
      ...(key && { "idempotency-key": key }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return {
    status: response.status,
    cacheControl: response.headers.get("cache-control"),
    text,
    body: text ? JSON.parse(text) : null,
  };
}

const eventPath = (eventId: string) => `/api/staff/performances/${eventId}`;

function pay(eventId: string, bookingId: string, options?: CallOptions) {
  return call("PUT", `${eventPath(eventId)}/bookings/${bookingId}/door-payment`, options);
}

function checkIn(
  eventId: string,
  target: { scanCode: string } | { ticketId: string },
  options: CallOptions = {},
) {
  return call("POST", `${eventPath(eventId)}/check-ins`, {
    key: randomUUID(),
    ...options,
    body: target,
  });
}

function undo(eventId: string, checkInId: string, options: CallOptions = {}) {
  return call("POST", `${eventPath(eventId)}/check-ins/${checkInId}/undo`, {
    key: randomUUID(),
    ...options,
  });
}

async function activeCheckIns(ticketId: string) {
  return database.db
    .select()
    .from(ticketCheckIns)
    .where(and(eq(ticketCheckIns.ticketId, ticketId), isNull(ticketCheckIns.undoneAt)));
}

describe("Event selection and access", () => {
  test("lists accessible published Events with today's and upcoming Events first", async () => {
    const organizer = await call("GET", "/api/staff/door/performances", {
      headers: auth.organizer,
    });
    expect(organizer.status).toBe(200);
    expect(organizer.cacheControl).toBe("no-store");
    expect(organizer.body.map(({ title }: { title: string }) => title)).toEqual([
      "Vinterkonsert",
      "Secret matinee",
      "open-rehearsal",
      "last-spring",
    ]);
    expect(organizer.body[1]).toMatchObject({
      venue: "Hidden Hall",
      address: "Gömda gatan 5, Göteborg",
    });
    expect(Object.keys(organizer.body[0]).sort()).toEqual([
      "address",
      "id",
      "startsAt",
      "timeZone",
      "title",
      "venue",
    ]);

    const door = await call("GET", "/api/staff/door/performances");
    expect(door.body).toEqual([
      {
        id: ids.concert,
        title: "Vinterkonsert",
        venue: "Konserthuset",
        address: "Götaplatsen 8, Göteborg",
        startsAt: "2027-12-04T18:00:00.000Z",
        timeZone: "Europe/Stockholm",
      },
    ]);
    expect((await call("GET", "/api/staff/door/performances", { headers: {} })).status).toBe(401);
  });

  test("checks the Staff Actor and Event on every operation", async () => {
    const { booking, tickets: issued } = await book(ids.matinee, 1);
    const checkInId = randomUUID();
    const matinee = eventPath(ids.matinee);
    const requests = [
      () => call("GET", `${matinee}/bookings?query=Guest`),
      () => call("GET", `${matinee}/bookings/${booking.id}`),
      () => pay(ids.matinee, booking.id),
      () => checkIn(ids.matinee, { ticketId: issued[0]!.id }),
      () => undo(ids.matinee, checkInId),
    ];
    for (const request of requests) {
      const response = await request();
      expect(response.status).toBe(403);
      expect(response.body).toEqual({ code: "STAFF_ACCESS_DENIED" });
    }
    for (const request of [
      () => call("GET", `${matinee}/bookings?query=Guest`, { headers: {} }),
      () => checkIn(ids.matinee, { ticketId: issued[0]!.id }, { headers: {} }),
      () => undo(ids.matinee, checkInId, { headers: {} }),
    ]) {
      expect((await request()).status).toBe(401);
    }
    expect(
      await database.db.$count(
        doorCommandReceipts,
        eq(doorCommandReceipts.performanceId, ids.matinee),
      ),
    ).toBe(0);
    expect(booking.paidAt).toBeNull();
  });

  test("treats draft and unknown Events as unavailable", async () => {
    const options = { headers: auth.organizer };
    for (const eventId of [ids.draft, randomUUID()]) {
      const search = await call("GET", `${eventPath(eventId)}/bookings?query=Guest`, options);
      expect(search).toMatchObject({ status: 404, body: { code: "PERFORMANCE_NOT_FOUND" } });
      const scan = await checkIn(eventId, { scanCode: "x" }, options);
      expect(scan).toMatchObject({ status: 404, body: { code: "PERFORMANCE_NOT_FOUND" } });
    }
    const invalid = await call(
      "GET",
      `/api/staff/performances/not-a-uuid/bookings?query=Guest`,
      options,
    );
    expect(invalid).toMatchObject({ status: 400, body: { code: "INVALID_REQUEST" } });
  });

  test("keeps Organizer Event management Organizer-only", async () => {
    expect((await call("GET", "/api/staff/events")).status).toBe(403);
    expect((await call("GET", "/api/staff/events", { headers: auth.organizer })).status).toBe(200);
    expect((await call("POST", `${eventPath(ids.concert)}/pause`)).status).toBe(403);
  });
});

describe("Booking lookup", () => {
  test("browses Bookings in contact order and continues after a new earlier Booking", async () => {
    const eventId = await insertEvent({ slug: "browse-bookings" });
    const path = `${eventPath(eventId)}/bookings`;
    const { booking: first } = await book(eventId, 1, "bea Baker");
    const { booking: last } = await book(eventId, 1, "Cleo Clark");
    const headers = auth.organizer;

    const firstPage = await call("GET", `${path}?limit=1`, { headers });
    expect(firstPage).toMatchObject({
      status: 200,
      body: { bookings: [{ id: first.id }], nextCursor: first.id },
    });

    await book(eventId, 1, "Ada Adams");
    const nextPage = await call("GET", `${path}?limit=1&after=${first.id}`, { headers });
    expect(nextPage.body).toMatchObject({ bookings: [{ id: last.id }], nextOffset: null });
    expect(nextPage.body.nextCursor).toBeUndefined();

    const filtered = await call("GET", `${path}?query=c`, { headers });
    expect(filtered.body.bookings).toMatchObject([{ id: last.id }]);
    expect((await call("GET", path)).status).toBe(403);
  });

  test("finds Bookings by exact reference or part of the contact name", async () => {
    const lind = await book(ids.concert, 2, "Ada Lindqvist");
    await book(ids.concert, 1, "Bo Lindgren");
    await book(ids.matinee, 1, "Cleo Lindberg");

    const byReference = await call(
      "GET",
      `${eventPath(ids.concert)}/bookings?query=${lind.booking.reference.toLowerCase()}`,
    );
    expect(byReference.status).toBe(200);
    expect(byReference.cacheControl).toBe("no-store");
    expect(byReference.body).toEqual({
      bookings: [
        {
          id: lind.booking.id,
          reference: lind.booking.reference,
          contactName: "Ada Lindqvist",
          ticketCount: 2,
          checkedInCount: 0,
          payment: {
            state: "due",
            totalDueMinor: 30000,
            amountDueMinor: 30000,
            currency: "SEK",
            paidAt: null,
            paidByStaffId: null,
          },
        },
      ],
      nextOffset: null,
    });

    const firstPage = await call("GET", `${eventPath(ids.concert)}/bookings?query=LIND&limit=1`);
    expect(
      firstPage.body.bookings.map(({ contactName }: { contactName: string }) => contactName),
    ).toEqual(["Ada Lindqvist"]);
    expect(firstPage.body.nextOffset).toBe(1);
    const secondPage = await call(
      "GET",
      `${eventPath(ids.concert)}/bookings?query=lind&limit=1&offset=1`,
    );
    expect(
      secondPage.body.bookings.map(({ contactName }: { contactName: string }) => contactName),
    ).toEqual(["Bo Lindgren"]);
    expect(secondPage.body.nextOffset).toBeNull();

    const wildcard = await call("GET", `${eventPath(ids.concert)}/bookings?query=%25%25`);
    expect(wildcard.body.bookings).toEqual([]);
    const tooMany = await call("GET", `${eventPath(ids.concert)}/bookings?query=lind&limit=51`);
    expect(tooMany.status).toBe(400);
  });

  test("returns Tickets for manual admission without email or scan codes", async () => {
    const { booking, tickets: issued } = await book(ids.concert, 3, "Dag Hammar");
    await pay(ids.concert, booking.id);
    const admitted = await checkIn(ids.concert, { scanCode: issued[1]!.scanCode });

    const detail = await call("GET", `${eventPath(ids.concert)}/bookings/${booking.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.checkedInCount).toBe(1);
    expect(detail.body.tickets).toEqual([
      { id: issued[0]!.id, number: 1, priceClassName: "Ordinary", checkIn: null },
      { id: issued[1]!.id, number: 2, priceClassName: "Ordinary", checkIn: admitted.body.checkIn },
      { id: issued[2]!.id, number: 3, priceClassName: "Ordinary", checkIn: null },
    ]);
    for (const response of [detail, admitted]) {
      expect(response.text).not.toContain(booking.bookerEmail);
      for (const ticket of issued) expect(response.text).not.toContain(ticket.scanCode);
    }

    const elsewhere = await call("GET", `${eventPath(ids.matinee)}/bookings/${booking.id}`, {
      headers: auth.organizer,
    });
    expect(elsewhere).toMatchObject({ status: 404, body: { code: "BOOKING_NOT_FOUND" } });
  });
});

describe("Door payment", () => {
  test("records one payment for the Booking and repeats the original mark", async () => {
    const { booking } = await book(ids.concert, 4);
    now = new Date("2027-12-04T17:30:00Z");
    const first = await pay(ids.concert, booking.id);
    expect(first.status).toBe(200);
    expect(first.cacheControl).toBe("no-store");
    expect(first.body).toEqual({
      result: "PAYMENT_RECORDED",
      bookingId: booking.id,
      payment: {
        state: "paid",
        totalDueMinor: 60000,
        amountDueMinor: 0,
        currency: "SEK",
        paidAt: "2027-12-04T17:30:00.000Z",
        paidByStaffId: ids.door,
      },
    });

    now = new Date("2027-12-04T17:35:00Z");
    const repeat = await pay(ids.concert, booking.id, { headers: auth.organizer });
    expect(repeat.body).toEqual({ ...first.body, result: "ALREADY_PAID" });
  });

  test("needs no payment for a free Booking and writes nothing", async () => {
    const { booking } = await book(ids.freeEvent, 2);
    const response = await pay(ids.freeEvent, booking.id, { headers: auth.organizer });
    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({
      code: "PAYMENT_NOT_REQUIRED",
      payment: { state: "not_required", totalDueMinor: 0, amountDueMinor: 0, paidAt: null },
    });
    const [stored] = await database.db.select().from(bookings).where(eq(bookings.id, booking.id));
    expect(stored?.paidAt).toBeNull();
  });

  test("keeps a committed payment when admission is retried after a lost response", async () => {
    const { booking, tickets: issued } = await book(ids.concert, 2);
    const recorded = await pay(ids.concert, booking.id);
    // The client never saw the response and retries both steps.
    const retried = await pay(ids.concert, booking.id, { headers: auth.organizer });
    expect(retried.body.payment).toEqual(recorded.body.payment);
    const admitted = await checkIn(ids.concert, { ticketId: issued[0]!.id });
    expect(admitted.body.result).toBe("CHECKED_IN");
  });
});

describe("Check-in", () => {
  test("admits each Ticket of a paid Booking separately", async () => {
    const { booking, tickets: issued } = await book(ids.concert, 3);
    const unpaid = await checkIn(ids.concert, { scanCode: issued[0]!.scanCode });
    expect(unpaid.status).toBe(409);
    expect(unpaid.body).toMatchObject({
      code: "PAYMENT_REQUIRED",
      replayed: false,
      bookingId: booking.id,
      payment: { state: "due", amountDueMinor: 45000 },
      ticket: { id: issued[0]!.id, number: 1, priceClassName: "Ordinary", checkIn: null },
    });

    await pay(ids.concert, booking.id);
    now = new Date("2027-12-04T17:40:00Z");
    const first = await checkIn(ids.concert, { scanCode: issued[0]!.scanCode });
    expect(first.status).toBe(200);
    expect(first.cacheControl).toBe("no-store");
    expect(first.body).toMatchObject({
      result: "CHECKED_IN",
      replayed: false,
      bookingId: booking.id,
      checkIn: {
        checkedInAt: "2027-12-04T17:40:00.000Z",
        checkedInByStaffId: ids.door,
        checkedInByStaffName: "Local Door Staff",
      },
    });
    expect(first.body.ticket).toEqual({
      id: issued[0]!.id,
      number: 1,
      priceClassName: "Ordinary",
      checkIn: first.body.checkIn,
    });

    const again = await checkIn(
      ids.concert,
      { scanCode: issued[0]!.scanCode },
      {
        headers: auth.organizer,
      },
    );
    expect(again.body).toMatchObject({ result: "ALREADY_CHECKED_IN", checkIn: first.body.checkIn });

    const manual = await checkIn(ids.concert, { ticketId: issued[2]!.id });
    expect(manual.body.result).toBe("CHECKED_IN");
    const [second] = await activeCheckIns(issued[1]!.id);
    expect(second).toBeUndefined();
  });

  test("admits a free Booking without payment", async () => {
    const { tickets: issued } = await book(ids.freeEvent, 1);
    const response = await checkIn(
      ids.freeEvent,
      { scanCode: issued[0]!.scanCode },
      {
        headers: auth.organizer,
      },
    );
    expect(response.body.result).toBe("CHECKED_IN");
  });

  test("distinguishes unknown, wrong-Event and malformed Tickets", async () => {
    const unknown = await checkIn(ids.concert, { scanCode: "not-a-ticket" });
    expect(unknown).toMatchObject({
      status: 404,
      body: { code: "TICKET_NOT_FOUND", replayed: false },
    });
    expect((await checkIn(ids.concert, { ticketId: randomUUID() })).body.code).toBe(
      "TICKET_NOT_FOUND",
    );

    const { booking, tickets: issued } = await book(ids.matinee, 1, "Matinee Guest");
    const wrong = await checkIn(ids.concert, { scanCode: issued[0]!.scanCode });
    expect(wrong.status).toBe(409);
    expect(wrong.body).toEqual({ code: "WRONG_PERFORMANCE", replayed: false });
    for (const secret of [booking.id, booking.reference, ids.matinee, "Secret matinee"]) {
      expect(wrong.text).not.toContain(secret);
    }
    const otherEventId = await checkIn(ids.concert, { ticketId: issued[0]!.id });
    expect(otherEventId).toMatchObject({
      status: 404,
      body: { code: "TICKET_NOT_FOUND", replayed: false },
    });

    for (const body of [{}, { scanCode: "a", ticketId: issued[0]!.id }, { ticketId: "nope" }]) {
      const response = await call("POST", `${eventPath(ids.concert)}/check-ins`, {
        body,
        key: randomUUID(),
      });
      expect(response).toMatchObject({ status: 400, body: { code: "INVALID_REQUEST" } });
    }
    const missingKey = await call("POST", `${eventPath(ids.concert)}/check-ins`, {
      body: { scanCode: issued[0]!.scanCode },
    });
    expect(missingKey.status).toBe(400);
  });
});

describe("Idempotent commands", () => {
  test("replays a completed check-in without writing and rejects a mismatched key", async () => {
    const { booking, tickets: issued } = await book(ids.concert, 2);
    await pay(ids.concert, booking.id);
    const key = randomUUID();
    const first = await checkIn(ids.concert, { ticketId: issued[0]!.id }, { key });
    const replay = await checkIn(ids.concert, { ticketId: issued[0]!.id }, { key });
    expect(replay.body).toEqual({ ...first.body, replayed: true });

    const conflict = await checkIn(ids.concert, { ticketId: issued[1]!.id }, { key });
    expect(conflict).toMatchObject({ status: 409, body: { code: "IDEMPOTENCY_CONFLICT" } });
    const undoConflict = await undo(ids.concert, first.body.checkIn.id, { key });
    expect(undoConflict.body).toEqual({ code: "IDEMPOTENCY_CONFLICT" });
    expect(await activeCheckIns(issued[1]!.id)).toHaveLength(0);

    // Receipts belong to the Staff Actor, so another actor's key is independent.
    const organizer = await checkIn(
      ids.concert,
      { ticketId: issued[1]!.id },
      {
        key,
        headers: auth.organizer,
      },
    );
    expect(organizer.body).toMatchObject({ result: "CHECKED_IN", replayed: false });
  });

  test("replays an unpaid outcome until staff scan again with a new key", async () => {
    const { booking, tickets: issued } = await book(ids.concert, 1);
    const key = randomUUID();
    expect((await checkIn(ids.concert, { ticketId: issued[0]!.id }, { key })).body.code).toBe(
      "PAYMENT_REQUIRED",
    );
    await pay(ids.concert, booking.id);
    const replay = await checkIn(ids.concert, { ticketId: issued[0]!.id }, { key });
    expect(replay.body).toMatchObject({ code: "PAYMENT_REQUIRED", replayed: true });
    expect((await checkIn(ids.concert, { ticketId: issued[0]!.id })).body.result).toBe(
      "CHECKED_IN",
    );
  });

  test("replays a check-in after undo with the Ticket's current state", async () => {
    const { booking, tickets: issued } = await book(ids.concert, 1);
    await pay(ids.concert, booking.id);
    const key = randomUUID();
    const admitted = await checkIn(ids.concert, { ticketId: issued[0]!.id }, { key });
    await undo(ids.concert, admitted.body.checkIn.id);

    const replay = await checkIn(ids.concert, { ticketId: issued[0]!.id }, { key });
    expect(replay.body).toMatchObject({
      result: "CHECKED_IN",
      replayed: true,
      checkIn: admitted.body.checkIn,
      ticket: { checkIn: null },
    });
    expect(await activeCheckIns(issued[0]!.id)).toHaveLength(0);
  });

  test("checks access before replaying a stored outcome", async () => {
    const { booking, tickets: issued } = await book(ids.concert, 1);
    await pay(ids.concert, booking.id);
    const key = randomUUID();
    await checkIn(ids.concert, { ticketId: issued[0]!.id }, { key });
    await database.db
      .update(staffEventGrants)
      .set({ revokedAt: new Date() })
      .where(eq(staffEventGrants.actorId, ids.door));
    try {
      const replay = await checkIn(ids.concert, { ticketId: issued[0]!.id }, { key });
      expect(replay.status).toBe(401);
      const [active] = await activeCheckIns(issued[0]!.id);
      expect(active?.checkedInByUserId).toBe(ids.door);
    } finally {
      await database.db
        .update(staffEventGrants)
        .set({ revokedAt: null })
        .where(eq(staffEventGrants.actorId, ids.door));
    }
  });
});

describe("Undo", () => {
  test("undoes a check-in once and keeps its admission history", async () => {
    const { booking, tickets: issued } = await book(ids.concert, 1);
    await pay(ids.concert, booking.id);
    now = new Date("2027-12-04T17:50:00Z");
    const admitted = await checkIn(ids.concert, { ticketId: issued[0]!.id });
    now = new Date("2027-12-04T17:51:00Z");
    const undone = await undo(ids.concert, admitted.body.checkIn.id, { headers: auth.organizer });
    expect(undone.status).toBe(200);
    expect(undone.body).toEqual({
      result: "UNDONE",
      replayed: false,
      bookingId: booking.id,
      checkIn: {
        ...admitted.body.checkIn,
        undoneAt: "2027-12-04T17:51:00.000Z",
        undoneByStaffId: ids.organizer,
      },
      ticket: { id: issued[0]!.id, number: 1, priceClassName: "Ordinary", checkIn: null },
    });

    const repeat = await undo(ids.concert, admitted.body.checkIn.id);
    expect(repeat.body).toEqual({ ...undone.body, result: "ALREADY_UNDONE" });

    const history = await database.db
      .select()
      .from(ticketCheckIns)
      .where(eq(ticketCheckIns.ticketId, issued[0]!.id));
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      checkedInByUserId: ids.door,
      undoneByUserId: ids.organizer,
    });
  });

  test("rejects a stale undo and a replayed undo leaves a newer admission active", async () => {
    const { booking, tickets: issued } = await book(ids.concert, 1);
    await pay(ids.concert, booking.id);
    const older = await checkIn(ids.concert, { ticketId: issued[0]!.id });
    const undoKey = randomUUID();
    await undo(ids.concert, older.body.checkIn.id, { key: undoKey });
    const newer = await checkIn(ids.concert, { ticketId: issued[0]!.id });
    expect(newer.body.result).toBe("CHECKED_IN");

    const stale = await undo(ids.concert, older.body.checkIn.id);
    expect(stale.status).toBe(409);
    expect(stale.body).toEqual({
      code: "STALE_CHECK_IN",
      replayed: false,
      ticket: {
        id: issued[0]!.id,
        number: 1,
        priceClassName: "Ordinary",
        checkIn: newer.body.checkIn,
      },
    });

    const replay = await undo(ids.concert, older.body.checkIn.id, { key: undoKey });
    expect(replay.body).toMatchObject({
      result: "UNDONE",
      replayed: true,
      ticket: { checkIn: newer.body.checkIn },
    });
    const [active] = await activeCheckIns(issued[0]!.id);
    expect(active?.id).toBe(newer.body.checkIn.id);
  });

  test("hides check-ins from other Events", async () => {
    const { booking, tickets: issued } = await book(ids.matinee, 1);
    await pay(ids.matinee, booking.id, { headers: auth.matineeDoor });
    const admitted = await checkIn(
      ids.matinee,
      { ticketId: issued[0]!.id },
      {
        headers: auth.matineeDoor,
      },
    );
    const response = await undo(ids.concert, admitted.body.checkIn.id);
    expect(response).toMatchObject({
      status: 404,
      body: { code: "CHECK_IN_NOT_FOUND", replayed: false },
    });
    expect(await activeCheckIns(issued[0]!.id)).toHaveLength(1);
  });
});

describe("Scan codes after an address correction", () => {
  test("refuses the replaced code and admits the new one", async () => {
    const { booking, tickets: issued } = await book(ids.concert, 1);
    await pay(ids.concert, booking.id);
    await database.db.insert(ticketDeliveries).values({ bookingId: booking.id });

    await createTicketDeliveries(database.db).correctRecipient(booking.id, ids.organizer, {
      email: "right@example.com",
      reason: "mistyped",
    });

    expect(await checkIn(ids.concert, { scanCode: issued[0]!.scanCode })).toMatchObject({
      status: 404,
      body: { code: "TICKET_NOT_FOUND" },
    });
    const [current] = await database.db.select().from(tickets).where(eq(tickets.id, issued[0]!.id));
    expect(await checkIn(ids.concert, { scanCode: current!.scanCode })).toMatchObject({
      status: 200,
      body: { result: "CHECKED_IN" },
    });
  });

  test("refuses the old code when the correction commits during the scan", async () => {
    const { booking, tickets: issued } = await book(ids.concert, 1);
    await pay(ids.concert, booking.id);

    const scan = await otherConnection.db.transaction(async (tx) => {
      await tx.select().from(bookings).where(eq(bookings.id, booking.id)).for("update");
      const pending = checkIn(ids.concert, { scanCode: issued[0]!.scanCode });
      const deadline = performance.now() + 5_000;
      for (;;) {
        const waiting = await tx.execute(
          sql`select 1 from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock'`,
        );
        if (waiting.length > 0) break;
        if (performance.now() > deadline) throw new Error("The scan did not wait for the Booking");
        await Bun.sleep(10);
      }
      await tx.update(tickets).set({ scanCode: randomUUID() }).where(eq(tickets.id, issued[0]!.id));
      return { pending };
    });

    expect(await scan.pending).toMatchObject({ status: 404, body: { code: "TICKET_NOT_FOUND" } });
    expect(await activeCheckIns(issued[0]!.id)).toHaveLength(0);
  });
});

describe("Concurrent door operations on independent connections", () => {
  test("admits a Ticket once when scans compete", async () => {
    for (let round = 0; round < 5; round++) {
      const { booking, tickets: issued } = await book(ids.concert, 1);
      await pay(ids.concert, booking.id);
      const scan = { scanCode: issued[0]!.scanCode };
      const results = await Promise.all(
        Array.from({ length: 6 }, (_, index) =>
          checkIn(
            ids.concert,
            scan,
            index % 2 ? { target: otherApp, headers: auth.organizer } : {},
          ),
        ),
      );
      expect(results.map(({ status }) => status)).toEqual(Array(6).fill(200));
      expect(results.filter(({ body }) => body.result === "CHECKED_IN")).toHaveLength(1);
      expect(new Set(results.map(({ body }) => body.checkIn.id)).size).toBe(1);
      expect(await activeCheckIns(issued[0]!.id)).toHaveLength(1);
    }
  });

  test("writes once when the same command arrives twice at once", async () => {
    const { booking, tickets: issued } = await book(ids.concert, 1);
    await pay(ids.concert, booking.id);
    const key = randomUUID();
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        checkIn(
          ids.concert,
          { ticketId: issued[0]!.id },
          {
            key,
            target: index % 2 ? otherApp : app,
          },
        ),
      ),
    );
    expect(results.map(({ body }) => body.replayed).sort()).toEqual([
      false,
      true,
      true,
      true,
      true,
      true,
    ]);
    expect(results.every(({ body }) => body.result === "CHECKED_IN")).toBe(true);
    const history = await database.db
      .select()
      .from(ticketCheckIns)
      .where(eq(ticketCheckIns.ticketId, issued[0]!.id));
    expect(history).toHaveLength(1);
  });

  test("never admits an unpaid Ticket while payment races admission", async () => {
    for (let round = 0; round < 5; round++) {
      const { booking, tickets: issued } = await book(ids.concert, 1);
      const [payment, admission] = await Promise.all([
        pay(ids.concert, booking.id, { headers: auth.organizer }),
        checkIn(ids.concert, { ticketId: issued[0]!.id }, { target: otherApp }),
      ]);
      expect(payment.body.result).toBe("PAYMENT_RECORDED");
      const active = await activeCheckIns(issued[0]!.id);
      if (admission.body.result === "CHECKED_IN") {
        expect(active).toHaveLength(1);
        const [paid] = await database.db.select().from(bookings).where(eq(bookings.id, booking.id));
        expect(paid!.paidAt!.getTime()).toBeLessThanOrEqual(
          new Date(active[0]!.checkedInAt).getTime(),
        );
      } else {
        expect(admission.body.code).toBe("PAYMENT_REQUIRED");
        expect(active).toHaveLength(0);
      }
    }
  });

  test("keeps at most one active check-in while undo races a new scan", async () => {
    for (let round = 0; round < 5; round++) {
      const { booking, tickets: issued } = await book(ids.concert, 1);
      await pay(ids.concert, booking.id);
      const admitted = await checkIn(ids.concert, { ticketId: issued[0]!.id });
      const [undone, rescan] = await Promise.all([
        undo(ids.concert, admitted.body.checkIn.id),
        checkIn(ids.concert, { ticketId: issued[0]!.id }, { target: otherApp }),
      ]);
      expect(undone.body.result).toBe("UNDONE");
      const active = await activeCheckIns(issued[0]!.id);
      if (rescan.body.result === "CHECKED_IN") {
        expect(active.map(({ id }) => id)).toEqual([rescan.body.checkIn.id]);
      } else {
        expect(rescan.body.result).toBe("ALREADY_CHECKED_IN");
        expect(active).toHaveLength(0);
      }
    }
  });
});

describe("Event door status", () => {
  test("returns only authorized Event data and counts active Check-ins across stations", async () => {
    const path = `${eventPath(ids.concert)}/door-status`;
    expect((await call("GET", path, { headers: {} })).status).toBe(401);
    expect((await call("GET", path, { headers: auth.matineeDoor })).status).toBe(403);
    expect(
      (await call("GET", `${eventPath(ids.draft)}/door-status`, { headers: auth.organizer }))
        .status,
    ).toBe(404);

    const initial = await call("GET", path);
    expect(initial.status).toBe(200);
    expect(initial.cacheControl).toBe("no-store");
    const initialCount = initial.body.checkedInCount;
    const initialTotal = initial.body.reservedTicketCount;
    expect(initial.body).toEqual({
      title: "Vinterkonsert",
      startsAt: "2027-12-04T18:00:00.000Z",
      checkedInCount: expect.any(Number),
      reservedTicketCount: expect.any(Number),
      verifiedAt: now.toISOString(),
    });

    const { booking, tickets: issued } = await book(ids.concert, 2);
    await book(ids.matinee, 1);
    expect((await call("GET", path)).body.reservedTicketCount).toBe(initialTotal + 2);
    await pay(ids.concert, booking.id);
    const admitted = await checkIn(ids.concert, { ticketId: issued[0]!.id }, { target: otherApp });
    expect(admitted.status).toBe(200);
    expect((await call("GET", path)).body).toMatchObject({
      checkedInCount: initialCount + 1,
      reservedTicketCount: initialTotal + 2,
    });
    expect((await undo(ids.concert, admitted.body.checkIn.id)).status).toBe(200);
    expect((await call("GET", path)).body).toMatchObject({
      checkedInCount: initialCount,
      reservedTicketCount: initialTotal + 2,
    });
  });
});
