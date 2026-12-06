import { ordinaryPrice } from "../../support/pricing-fixtures";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createApp } from "~/app";
import { createPublicBooking } from "~/features/bookings/public-service";
import { publicEvent, publicEventSummary } from "~/features/events/contracts";
import { findPublishedEvent, listPublishedEvents } from "~/features/events/service";
import { insertEvent } from "../../support/fixtures";
import { createTestDatabase } from "../../support/test-db";

let database: Awaited<ReturnType<typeof createTestDatabase>> | undefined;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  const testDatabase = await createTestDatabase();
  database = testDatabase;
  await insertEvent(testDatabase.db, {
    slug: "published-performance",
    title: "Published performance",
    venue: "Concert Hall",
    status: "published",
  });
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
    getPublishedEvent: (slug) => findPublishedEvent(testDatabase.db, slug, clock),
    getPublishedEvents: () => listPublishedEvents(testDatabase.db, clock()),
    reserveBooking: createPublicBooking(testDatabase.db, clock),
  });
}, 30_000);

afterAll(async () => {
  await database?.close();
});

test("lists published performances, including paused and past performances, without private fields", async () => {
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
    startsAt: "2027-02-12T18:00:00.000Z",
    timeZone: "Europe/Stockholm",
  });
});

test("returns the documented public projection for a published performance", async () => {
  const response = await app.request("/api/events/published-performance");
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("application/json");
  const event = publicEvent.parse(await response.json());
  expect(event).toEqual({
    slug: "published-performance",
    title: "Published performance",
    description: "A choral performance.",
    venue: "Concert Hall",
    startsAt: "2027-02-12T18:00:00.000Z",
    timeZone: "Europe/Stockholm",
    bookingOpensAt: null,
    bookingClosesAt: null,
    bookingState: "open",
    priceClasses: [ordinaryPrice()],
    allowReservations: true,
    currency: "SEK",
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
