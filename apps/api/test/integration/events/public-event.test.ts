import { afterAll, beforeAll, expect, test } from "bun:test";
import { createApp } from "../../../src/app";
import { publicEvent } from "../../../src/features/events/contracts";
import { findPublishedEvent } from "../../../src/features/events/service";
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
  app = createApp({ getPublishedEvent: (slug) => findPublishedEvent(testDatabase.db, slug) });
}, 30_000);

afterAll(async () => {
  await database?.close();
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
    doorPriceMinor: 12500,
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
