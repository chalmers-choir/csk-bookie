import { afterAll, beforeAll, expect, test } from "bun:test";
import { createApp } from "~/app";
import { createLocalSignIn, seedLocalStaff } from "~/auth/local-staff";
import { createStaffResolver } from "~/auth/sessions";
import type { StaffRole } from "~/auth/staff";
import { createVolunteerAccess } from "~/auth/volunteer-access";
import { createOnlineCheckout } from "~/features/payments/online-checkout";
import { createPublicBooking } from "~/features/bookings/public-service";
import { createDiscounts } from "~/features/discounts/service";
import { createDoorCommands } from "~/features/door/commands";
import { createDoorLookup } from "~/features/door/lookup";
import {
  organizerEvent,
  organizerPerformance,
  type OrganizerEventInput,
} from "~/features/events/organizer-contracts";
import { createOrganizerEvents } from "~/features/events/organizer-service";
import { findPublicEvent, listPublicEvents } from "~/features/events/service";
import { insertEvent } from "../../support/fixtures";
import { ordinaryPrice, ordinaryQuote } from "../../support/pricing-fixtures";
import { createTestDatabase } from "../../support/test-db";

const now = new Date("2027-04-01T12:00:00Z");
const schedule = {
  timeZone: "Europe/Stockholm",
  startsAtLocal: "2027-04-02T19:00",
  bookingOpensAtLocal: null,
  bookingClosesAtLocal: null,
};

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let app: ReturnType<typeof createApp>;
const auth = {} as Record<StaffRole, Record<string, string>>;

beforeAll(async () => {
  database = await createTestDatabase();
  const { db } = database;
  const clock = () => now;
  await insertEvent(db, {
    slug: "winter-concert",
    title: "Winter concert",
    venue: "Concert Hall",
    status: "published",
    startsAt: new Date("2027-12-04T18:00:00Z"),
  });
  await seedLocalStaff(db);
  app = createApp({
    events: {
      list: () => listPublicEvents(db, now),
      get: (slug, origin) => findPublicEvent(db, { slug }, { origin, now }),
    },
    reserveBooking: createPublicBooking(db, clock),
    onlineCheckout: createOnlineCheckout(db, {
      returnOrigin: "http://127.0.0.1:5173",
      webhookOrigin: "https://example.test",
      provider: {
        async create() {
          throw new Error("A Free-entry Event never reaches the payment provider");
        },
        async get() {
          throw new Error("A Free-entry Event never reaches the payment provider");
        },
        refund: async () => {
          throw new Error("Refunds are not used here");
        },
        listRefunds: async () => [],
      },
    }),
    organizerEvents: createOrganizerEvents(db, { clock }),
    discounts: createDiscounts(db),
    door: { lookup: createDoorLookup(db, clock), commands: createDoorCommands(db, clock) },
    volunteerAccess: createVolunteerAccess(db, { now: clock }),
    resolveStaffActor: createStaffResolver(db),
    localSignIn: createLocalSignIn(db),
  });
  for (const role of ["organizer", "door"] as const) {
    const response = await app.request("/api/staff/dev/sign-in", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ role, transport: "bearer" }),
    });
    expect(response.status).toBe(200);
    auth[role] = { authorization: `Bearer ${(await response.json()).token}` };
  }
}, 30_000);

afterAll(async () => {
  await database?.close();
});

function send(method: string, path: string, body?: unknown, headers = auth.organizer) {
  return app.request(path, {
    method,
    headers: body === undefined ? headers : { ...headers, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function createEvent(slug: string, input: Partial<OrganizerEventInput> = {}) {
  const response = await send("POST", "/api/staff/events", {
    slug,
    title: "Open rehearsal",
    summary: "Come and listen.",
    body: "An open rehearsal.",
    venue: "Kårhuset",
    address: "Chalmersplatsen 1, Göteborg",
    freeEntry: true,
    ...input,
  });
  expect(response.status).toBe(201);
  return organizerEvent.parse(await response.json());
}

async function addPerformance(eventId: string, input: Record<string, unknown> = {}) {
  const response = await send("POST", `/api/staff/events/${eventId}/performances`, {
    schedule,
    ...input,
  });
  expect(response.status).toBe(201);
  return organizerPerformance.parse(await response.json());
}

/** A Free-entry Event with one published Performance. */
async function publishedFreeEntryEvent(slug: string) {
  const event = await createEvent(slug);
  const performance = await addPerformance(event.id);
  expect((await send("POST", `/api/staff/performances/${performance.id}/publish`)).status).toBe(
    200,
  );
  return { event, performance };
}

test("a published Free-entry Event is listed and has no booking path", async () => {
  const { event, performance } = await publishedFreeEntryEvent("open-rehearsal");
  expect(event).toMatchObject({ freeEntry: true, priceClasses: [], currency: null });
  expect(performance).toMatchObject({ capacity: null, bookingState: null });

  const list = await app.request("/api/events");
  expect(await list.json()).toContainEqual(
    expect.objectContaining({ slug: "open-rehearsal", title: "Open rehearsal" }),
  );

  const page = await app.request("/api/events/open-rehearsal");
  expect(page.status).toBe(200);
  expect(await page.json()).toMatchObject({
    freeEntry: true,
    priceClasses: [],
    allowReservations: false,
    currency: null,
    performances: [
      {
        id: performance.id,
        venue: "Kårhuset",
        startsAt: "2027-04-02T17:00:00.000Z",
        bookingOpensAt: null,
        bookingClosesAt: null,
        bookingState: null,
      },
    ],
  });
});

function attempt(performanceId: string, path: "bookings" | "checkout", payment = "door") {
  return app.request(`/api/performances/${performanceId}/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
    body: JSON.stringify({
      name: "Guest",
      email: "guest@example.test",
      payment,
      quote: ordinaryQuote(),
    }),
  });
}

test("booking and checkout refuse a Free-entry Event", async () => {
  const { performance } = await publishedFreeEntryEvent("free-booking");

  const booking = await attempt(performance.id, "bookings");
  expect(booking.status).toBe(409);
  expect(await booking.json()).toEqual({ code: "FREE_ENTRY_EVENT" });

  const checkout = await attempt(performance.id, "checkout", "online");
  expect(checkout.status).toBe(409);
  expect(await checkout.json()).toEqual({ code: "FREE_ENTRY_EVENT" });
});

test("Discount code endpoints refuse a Free-entry Event", async () => {
  const { event, performance } = await publishedFreeEntryEvent("free-discounts");
  const discounts = `/api/staff/events/${event.id}/discounts`;

  const settings = await send("GET", discounts);
  expect(settings.status).toBe(409);
  expect(await settings.json()).toEqual({ code: "FREE_ENTRY_EVENT" });

  const priceClass = await send("POST", `${discounts}/price-classes`, {
    name: "Friends",
    priceMinor: 5000,
  });
  expect(priceClass.status).toBe(409);
  expect(await priceClass.json()).toEqual({ code: "FREE_ENTRY_EVENT" });

  const lookUp = await send("POST", `/api/performances/${performance.id}/discount`, {
    code: "FRIENDS",
  });
  expect(lookUp.status).toBe(409);
  expect(await lookUp.json()).toEqual({ code: "FREE_ENTRY_EVENT" });
});

test("door Event selection and Door Staff grants leave out a Free-entry Event", async () => {
  const { event, performance } = await publishedFreeEntryEvent("free-door");

  const selection = await send("GET", "/api/staff/door/performances");
  expect(selection.status).toBe(200);
  const listed = (await selection.json()) as Array<{ id: string; title: string }>;
  expect(listed.map(({ title }) => title)).toContain("Winter concert");
  expect(listed.map(({ id }) => id)).not.toContain(performance.id);

  const status = await send("GET", `/api/staff/performances/${performance.id}/door-status`);
  expect(status.status).toBe(404);
  expect(await status.json()).toEqual({ code: "PERFORMANCE_NOT_FOUND" });

  const grant = await send("POST", "/api/staff/door-staff-grants", {
    eventId: event.id,
    performanceIds: [performance.id],
    displayName: "Volunteer",
  });
  expect(grant.status).toBe(409);
  expect(await grant.json()).toEqual({ code: "FREE_ENTRY_EVENT" });
});

const ticketSettings = { priceClasses: [ordinaryPrice()], currency: "SEK" };

/** A ticketed Event with one published Performance. */
async function publishedTicketedEvent(slug: string) {
  const event = await createEvent(slug, {
    freeEntry: false,
    allowReservations: true,
    ...ticketSettings,
  });
  const performance = await addPerformance(event.id, { capacity: 20 });
  expect((await send("POST", `/api/staff/performances/${performance.id}/publish`)).status).toBe(
    200,
  );
  return { event, performance };
}

test("an Event without Bookings switches to free entry and back", async () => {
  const { event } = await publishedTicketedEvent("switching-concert");
  const path = `/api/staff/events/${event.id}`;

  const free = await send("PATCH", path, { freeEntry: true });
  expect(free.status).toBe(200);
  expect(await free.json()).toMatchObject({
    freeEntry: true,
    priceClasses: [],
    currency: null,
    allowReservations: false,
    performances: [{ capacity: null, bookingState: null }],
  });

  const withoutPrices = await send("PATCH", path, { freeEntry: false });
  expect(withoutPrices.status).toBe(400);

  const ticketed = await send("PATCH", path, { freeEntry: false, ...ticketSettings });
  expect(ticketed.status).toBe(200);
  expect(await ticketed.json()).toMatchObject({
    freeEntry: false,
    ...ticketSettings,
    performances: [{ capacity: 0, bookingState: "sold_out" }],
  });
});

test("an Event with Bookings can't switch to free entry", async () => {
  const { event, performance } = await publishedTicketedEvent("booked-concert");
  expect((await attempt(performance.id, "bookings")).status).toBe(201);

  const response = await send("PATCH", `/api/staff/events/${event.id}`, { freeEntry: true });
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ code: "EVENT_HAS_BOOKINGS" });
});

test("a Free-entry Event takes no ticket settings", async () => {
  const withPrices = await send("POST", "/api/staff/events", {
    slug: "priced-free-event",
    title: "Open rehearsal",
    summary: "Come and listen.",
    body: "An open rehearsal.",
    freeEntry: true,
    ...ticketSettings,
  });
  expect(withPrices.status).toBe(400);

  const event = await createEvent("free-settings");
  const withCapacity = await send("POST", `/api/staff/events/${event.id}/performances`, {
    schedule,
    capacity: 20,
  });
  expect(withCapacity.status).toBe(400);
  const withWindow = await send("POST", `/api/staff/events/${event.id}/performances`, {
    schedule: { ...schedule, bookingOpensAtLocal: "2027-04-01T09:00" },
  });
  expect(withWindow.status).toBe(400);
});

test("a Free-entry Performance has no capacity or Booking pause", async () => {
  const { performance } = await publishedFreeEntryEvent("free-performance");
  const path = `/api/staff/performances/${performance.id}`;

  const capacity = await send("PATCH", path, { capacity: 10 });
  expect(capacity.status).toBe(400);

  const pause = await send("POST", `${path}/pause`);
  expect(pause.status).toBe(409);
  expect(await pause.json()).toEqual({ code: "FREE_ENTRY_EVENT" });
});
