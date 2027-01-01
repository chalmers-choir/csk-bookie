import { testImageStorage } from "../../support/image-storage";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { z } from "@hono/zod-openapi";
import { createApp } from "~/app";
import { createLocalSignIn, seedLocalStaff } from "~/auth/local-staff";
import { createStaffResolver } from "~/auth/sessions";
import { createPublicBooking } from "~/features/bookings/public-service";
import { createDiscounts } from "~/features/discounts/service";
import { createEventImages } from "~/features/event-images/service";
import { eventFiles } from "~/features/event-images/storage";
import {
  organizerEvent,
  organizerPerformance,
  type OrganizerEventInput,
} from "~/features/events/organizer-contracts";
import { createOrganizerEvents } from "~/features/events/organizer-service";
import { websiteConcert } from "~/features/website/contracts";
import { createWebsiteConcerts } from "~/features/website/service";
import { insertEvent } from "../../support/fixtures";
import { createTestDatabase } from "../../support/test-db";

const bookieOrigin = "https://bookie.example";
const staffEvents = "/api/staff/events";
let now = new Date("2027-04-01T12:00:00Z");
const clock = () => now;

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let app: ReturnType<typeof createApp>;
let organizerAuth: Record<string, string>;

beforeAll(async () => {
  database = await createTestDatabase();
  const { db } = database;
  // The local staff seed needs this Event. Its Performance stays a draft.
  await insertEvent(db, { slug: "winter-concert", title: "Winter concert", venue: "Hall" });
  await seedLocalStaff(db);
  app = createApp({
    reserveBooking: createPublicBooking(db, clock),
    organizerEvents: createOrganizerEvents(db, { clock }),
    eventImages: createEventImages(db, eventFiles(db, testImageStorage())),
    discounts: createDiscounts(db),
    websiteConcerts: createWebsiteConcerts(db),
    publicOrigin: bookieOrigin,
    resolveStaffActor: createStaffResolver(db),
    localSignIn: createLocalSignIn(db),
  });
  const signIn = await app.request("/api/staff/dev/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ role: "organizer", transport: "bearer" }),
  });
  organizerAuth = { authorization: `Bearer ${(await signIn.json()).token}` };
}, 30_000);

afterAll(async () => {
  await database?.close();
});

function send(method: string, path: string, body?: unknown) {
  return app.request(path, {
    method,
    headers:
      body === undefined ? organizerAuth : { ...organizerAuth, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function createEvent(slug: string, input: Partial<OrganizerEventInput> = {}) {
  const response = await send("POST", staffEvents, {
    slug,
    title: "Julkonsert",
    summary: "Julmusik med hela kören.",
    body: "Första stycket.\n\nAndra stycket.",
    venue: "Vasaaulan",
    address: "Hörsalsvägen 1, Göteborg",
    priceClasses: [
      {
        id: "11111111-1111-4111-8111-111111111111",
        name: "Ordinarie",
        onlinePriceMinor: 15000,
        doorPriceMinor: 18000,
      },
      {
        id: "22222222-2222-4222-8222-222222222222",
        name: "Student",
        onlinePriceMinor: 8000,
        doorPriceMinor: null,
      },
    ],
    currency: "SEK",
    ...input,
  });
  expect(response.status).toBe(201);
  return organizerEvent.parse(await response.json());
}

async function addPerformance(
  eventId: string,
  startsAtLocal: string,
  input: Record<string, unknown> = { capacity: 100 },
) {
  const response = await send("POST", `${staffEvents}/${eventId}/performances`, {
    schedule: {
      timeZone: "Europe/Stockholm",
      startsAtLocal,
      bookingOpensAtLocal: null,
      bookingClosesAtLocal: null,
    },
    ...input,
  });
  expect(response.status).toBe(201);
  return organizerPerformance.parse(await response.json());
}

async function publish(performanceId: string) {
  expect((await send("POST", `/api/staff/performances/${performanceId}/publish`)).status).toBe(200);
}

async function uploadImage(eventId: string, fields: Record<string, string>) {
  const form = new FormData();
  const bytes = await Bun.file(new URL("../../fixtures/images/photo.png", import.meta.url)).bytes();
  form.set("file", new File([bytes], "photo.png"));
  for (const [field, value] of Object.entries(fields)) form.set(field, value);
  const response = await app.request(`${staffEvents}/${eventId}/image`, {
    method: "PUT",
    headers: organizerAuth,
    body: form,
  });
  expect(response.status).toBe(200);
  return organizerEvent.parse(await response.json());
}

async function readFeed() {
  const response = await app.request("/api/website/concerts");
  expect(response.status).toBe(200);
  return { response, concerts: z.array(websiteConcert).parse(await response.json()) };
}

test("the feed shows a ticketed Event with its published Performances and public prices", async () => {
  const event = await createEvent("julkonsert-2027", {
    subchoirs: ["kk", "mk"],
    paymentNote: "Swish går bra i dörren.",
  });
  const withImage = await uploadImage(event.id, { alt: "Kören sjunger", credit: "Anna Foto" });
  const first = await addPerformance(event.id, "2027-04-02T19:00");
  const moved = await addPerformance(event.id, "2027-04-03T15:00", {
    capacity: 50,
    locationOverride: {
      venue: "Kårhuset",
      address: "Chalmersplatsen 1, Göteborg",
      directions: "Ingång från torget.",
    },
  });
  await addPerformance(event.id, "2027-04-04T15:00");
  await publish(first.id);
  await publish(moved.id);
  const codeOnly = await send("POST", `${staffEvents}/${event.id}/discounts/price-classes`, {
    name: "Körmedlem",
    priceMinor: 0,
  });
  expect(codeOnly.status).toBe(201);

  const { response, concerts } = await readFeed();
  expect(response.headers.get("cache-control")).toBe(
    "public, s-maxage=60, stale-while-revalidate=86400",
  );
  const version = withImage.image!.url.split("/").at(-1);
  expect(concerts.find(({ slug }) => slug === "julkonsert-2027")).toEqual({
    slug: "julkonsert-2027",
    title: "Julkonsert",
    summary: "Julmusik med hela kören.",
    body: "Första stycket.\n\nAndra stycket.",
    paymentNote: "Swish går bra i dörren.",
    image: {
      url: `https://bookie.example/api/events/julkonsert-2027/image/${version}`,
      alt: "Kören sjunger",
      credit: "Anna Foto",
      focalPoint: { x: 50, y: 50 },
      width: 30,
      height: 20,
    },
    poster: null,
    subchoirs: ["mk", "kk"],
    freeEntry: false,
    currency: "SEK",
    prices: [
      { name: "Ordinarie", onlinePriceMinor: 15000, doorPriceMinor: 18000 },
      { name: "Student", onlinePriceMinor: 8000, doorPriceMinor: null },
    ],
    bookingUrl: "https://bookie.example/events/julkonsert-2027",
    performances: [
      {
        startsAt: "2027-04-02T17:00:00.000Z",
        timeZone: "Europe/Stockholm",
        location: { venue: "Vasaaulan", address: "Hörsalsvägen 1, Göteborg", directions: null },
      },
      {
        startsAt: "2027-04-03T13:00:00.000Z",
        timeZone: "Europe/Stockholm",
        location: {
          venue: "Kårhuset",
          address: "Chalmersplatsen 1, Göteborg",
          directions: "Ingång från torget.",
        },
      },
    ],
  });
});

test("a Discount code's Code-only Price class never appears in the feed", async () => {
  const event = await createEvent("vaarkonsert-2027");
  await publish((await addPerformance(event.id, "2027-04-05T19:00")).id);
  const discounts = `${staffEvents}/${event.id}/discounts`;
  const codeOnly = await send("POST", `${discounts}/price-classes`, {
    name: "Körmedlem",
    priceMinor: 0,
  });
  expect(codeOnly.status).toBe(201);
  const code = await send("POST", `${discounts}/codes`, {
    code: "KORMEDLEM",
    priceClassId: (await codeOnly.json()).id,
    ticketLimit: null,
    expiresAtLocal: null,
    note: null,
  });
  expect(code.status).toBe(201);

  const { concerts } = await readFeed();
  const concert = concerts.find(({ slug }) => slug === "vaarkonsert-2027");
  expect(concert?.prices.map(({ name }) => name)).toEqual(["Ordinarie", "Student"]);
});

test("the feed shows a Free-entry Event without prices or a booking link", async () => {
  const event = await createEvent("open-rehearsal-2027", {
    freeEntry: true,
    priceClasses: [],
    currency: null,
  });
  await publish((await addPerformance(event.id, "2027-04-05T18:00", {})).id);

  const { concerts } = await readFeed();
  expect(concerts.find(({ slug }) => slug === "open-rehearsal-2027")).toMatchObject({
    image: null,
    freeEntry: true,
    currency: null,
    prices: [],
    bookingUrl: null,
    performances: [{ startsAt: "2027-04-05T16:00:00.000Z", timeZone: "Europe/Stockholm" }],
  });
});

test("the feed keeps past Events and leaves out Events with only draft Performances", async () => {
  const past = await createEvent("varkonsert-2027");
  // Record a concert after it happened; its public feed entry must be indistinguishable
  // from one published before the date.
  await publish((await addPerformance(past.id, "2027-03-01T19:00")).id);
  const draft = await createEvent("hostkonsert-2027");
  await addPerformance(draft.id, "2027-10-01T19:00");
  now = new Date("2027-05-01T12:00:00Z");

  const slugs = (await readFeed()).concerts.map(({ slug }) => slug);
  expect(slugs).toContain("varkonsert-2027");
  expect(slugs).not.toContain("hostkonsert-2027");
  expect(slugs).not.toContain("winter-concert");
  expect(slugs.indexOf("varkonsert-2027")).toBeLessThan(slugs.indexOf("julkonsert-2027"));
});
