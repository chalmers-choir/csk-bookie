import { ordinaryPrice } from "../../support/pricing-fixtures";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createApp } from "~/app";
import { createPublicBooking } from "~/features/bookings/public-service";
import { publicEvent, publicEventSummary } from "~/features/events/contracts";
import { findPublicEvent, listPublicEvents } from "~/features/events/service";
import { performances } from "~/features/events/tables";
import { insertEvent } from "../../support/fixtures";
import { createTestDatabase } from "../../support/test-db";

let database: Awaited<ReturnType<typeof createTestDatabase>> | undefined;
let app: ReturnType<typeof createApp>;
let publishedId: string;

beforeAll(async () => {
  const testDatabase = await createTestDatabase();
  database = testDatabase;
  const published = await insertEvent(testDatabase.db, {
    slug: "published-performance",
    title: "Published performance",
    venue: "Concert Hall",
    status: "published",
  });
  publishedId = published.id;
  // A second published Performance and a draft one of the same Event.
  await testDatabase.db.insert(performances).values([
    {
      eventId: published.eventId,
      venue: "Second Hall",
      address: "Andra gatan 2, Göteborg",
      startsAt: new Date("2027-02-13T18:00:00Z"),
      timeZone: "Europe/Stockholm",
      capacity: 10,
      status: "published",
      firstPublishedAt: new Date("2026-01-01T00:00Z"),
    },
    {
      eventId: published.eventId,
      venue: "Draft Hall",
      address: "Utkastgatan 3, Göteborg",
      startsAt: new Date("2027-02-14T18:00:00Z"),
      timeZone: "Europe/Stockholm",
      capacity: 10,
    },
  ]);
  await insertEvent(testDatabase.db, {
    slug: "draft-performance",
    title: "Draft performance",
    venue: "Private venue",
    status: "draft",
  });
  for (const [slug, startsAt] of [
    ["earlier-performance", "2027-01-02T18:00:00Z"],
    ["recent-performance", "2027-01-31T18:00:00Z"],
    ["later-performance", "2027-03-01T18:00:00Z"],
  ] as const) {
    await insertEvent(testDatabase.db, {
      slug,
      title: slug,
      venue: "Concert Hall",
      status: "published",
      startsAt: new Date(startsAt),
      bookingsPaused: true,
    });
  }
  const clock = () => new Date("2027-02-01T12:00:00Z");
  app = createApp({
    events: {
      list: () => listPublicEvents(testDatabase.db, clock()),
      get: (slug, origin) => findPublicEvent(testDatabase.db, { slug }, { origin, now: clock() }),
    },
    reserveBooking: createPublicBooking(testDatabase.db, clock),
  });
}, 30_000);

afterAll(async () => {
  await database?.close();
});

test("lists Events with a published Performance, including paused and past ones, by their next Performance", async () => {
  const response = await app.request("/api/events");
  expect(response.status).toBe(200);
  const published = publicEventSummary.array().parse(await response.json());
  expect(published.map(({ slug }) => slug)).toEqual([
    "published-performance",
    "later-performance",
    "recent-performance",
    "earlier-performance",
  ]);
  expect(published[0]).toEqual({
    slug: "published-performance",
    title: "Published performance",
    venue: "Concert Hall",
    address: "Testgatan 1, Göteborg",
    startsAt: "2027-02-12T18:00:00.000Z",
    timeZone: "Europe/Stockholm",
    upcomingCount: 2,
  });
});

test("returns the Event with its published Performances in start order", async () => {
  const response = await app.request("/api/events/published-performance");
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("application/json");
  const event = publicEvent.parse(await response.json());
  expect(event).toEqual({
    slug: "published-performance",
    title: "Published performance",
    summary: "A choral performance.",
    body: "An evening of choral music.",
    paymentNote: null,
    image: null,
    poster: null,
    freeEntry: false,
    priceClasses: [ordinaryPrice()],
    allowReservations: true,
    currency: "SEK",
    subchoirs: [],
    performances: [
      {
        id: publishedId,
        venue: "Concert Hall",
        address: "Testgatan 1, Göteborg",
        directions: null,
        startsAt: "2027-02-12T18:00:00.000Z",
        timeZone: "Europe/Stockholm",
        bookingOpensAt: null,
        bookingClosesAt: null,
        bookingState: "open",
        started: false,
      },
      expect.objectContaining({
        venue: "Second Hall",
        address: "Andra gatan 2, Göteborg",
        bookingState: "open",
      }),
    ],
  });
});

test.each(["draft-performance", "missing-performance"])("hides %s", async (slug) => {
  const response = await app.request(`/api/events/${slug}`);
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ code: "EVENT_NOT_FOUND" });
});

test("returns the documented validation error for a malformed slug", async () => {
  const response = await app.request("/api/events/BAD_slug");
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ code: "INVALID_REQUEST" });
});
