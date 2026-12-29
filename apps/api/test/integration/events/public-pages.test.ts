import { memoryStorage } from "@chalmers-choir/storage";
import { eventFiles } from "~/features/event-images/storage";
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { PublicRuntime } from "@chalmers-choir/runtime";
import { eq } from "drizzle-orm";
import { readFileSync } from "node:fs";
import { createApp } from "~/app";
import { createPublicBooking } from "~/features/bookings/public-service";
import { findPublicEvent, listPublicEvents } from "~/features/events/service";
import { events, performances } from "~/features/events/tables";
import { insertEvent } from "../../support/fixtures";
import { createTestDatabase } from "../../support/test-db";

const template = readFileSync(new URL("../../../../web/index.html", import.meta.url), "utf8");
let database: Awaited<ReturnType<typeof createTestDatabase>> | undefined;
let draftId: string;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  database = await createTestDatabase();
  const { db } = database;
  await insertEvent(db, {
    slug: "winter-concert",
    title: "Vinterkonsert",
    summary: 'Kör & musik "</script><script>alert(1)</script>',
    body: "Kören sjunger julsånger.\n\nEfteråt bjuder vi på glögg.",
    paymentNote: "Biljetter kan också köpas i dörren med Swish.",
    venue: "Konserthuset",
    address: "Götaplatsen 8, Göteborg",
    status: "published",
  });
  const draft = await insertEvent(db, {
    slug: "draft-concert",
    title: "Hemlig konsert",
    venue: "Privat lokal",
    status: "draft",
  });
  draftId = draft.id;
  app = appWithEnvironment();
}, 30_000);

function appWithEnvironment(environment?: PublicRuntime["environment"]) {
  if (!database) throw new Error("Test database is not ready");
  const { db } = database;
  return createApp({
    metadata: { version: "dev", environment },
    events: {
      list: () => listPublicEvents(db),
      get: (slug, origin) => findPublicEvent(db, { slug }, { origin }),
    },
    reserveBooking: createPublicBooking(db),
    web: { template, origin: "https://tickets.example.test" },
  });
}

afterAll(async () => {
  await database?.close();
});

test("serves the published Event links in the initial Swedish home page", async () => {
  const response = await app.request("http://proxy.test/");
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("text/html");
  expect(response.headers.get("content-security-policy")).toContain("default-src 'self'");
  const html = await response.text();
  expect(html).toContain('<html lang="sv">');
  expect(html).toContain('<link rel="canonical" href="https://tickets.example.test/" />');
  expect(html).toContain("<h1>Körsång live</h1>");
  expect(html).toContain('<a href="/events/winter-concert">Vinterkonsert</a>');
  expect(html).not.toContain("Hemlig konsert");
});

test("serves Event metadata, local date and venue with a Swedish canonical URL", async () => {
  const response = await app.request("/events/winter-concert?lang=en&performance=second");
  expect(response.status).toBe(200);
  const html = await response.text();
  expect(html).toContain("<title>Vinterkonsert | Chalmers Sångkör</title>");
  expect(html).toContain(
    '<link rel="canonical" href="https://tickets.example.test/events/winter-concert" />',
  );
  expect(html).toContain('<meta property="og:title" content="Vinterkonsert | Chalmers Sångkör"');
  expect(html).toContain('<meta name="description" content="Kör &amp; musik &quot;');
  expect(html).not.toContain("hreflang");
  expect(html).toContain("<h1>Vinterkonsert</h1>");
  expect(html).toContain("<p>Kören sjunger julsånger.</p>");
  expect(html).toContain("<p>Efteråt bjuder vi på glögg.</p>");
  expect(html).toContain("Biljetter kan också köpas i dörren med Swish.");
  expect(html).toContain('<time datetime="2027-02-12T18:00:00.000Z">');
  expect(html).toContain("19:00");
  expect(html).toContain("Konserthuset, Götaplatsen 8, Göteborg");
  expect(html).not.toContain("<script>alert(1)</script>");
  const json = html.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)?.[1];
  expect(JSON.parse(json ?? "")).toMatchObject({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "MusicEvent",
        name: "Vinterkonsert",
        description: 'Kör & musik "</script><script>alert(1)</script>',
        startDate: "2027-02-12T18:00:00.000Z",
        location: {
          "@type": "Place",
          name: "Konserthuset",
          address: "Götaplatsen 8, Göteborg",
        },
      },
    ],
  });
});

test.each(["draft-concert", "absent-concert", "BAD_slug", "%E0%A4%A", "bad.slug"])(
  "returns an HTML 404 for %s",
  async (slug) => {
    const response = await app.request(`/events/${slug}`);
    expect(response.status).toBe(404);
    expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
    const html = await response.text();
    expect(html).toContain("<h1>Evenemanget är inte tillgängligt</h1>");
    expect(html).not.toContain("Hemlig konsert");
  },
);

test.each([
  "/changelog",
  "/staff",
  "/staff/events/event-id/preview",
  "/events/winter-concert/checkout",
  "/events/winter-concert/checkout/return-id",
])("serves the React shell with noindex at %s", async (path) => {
  const response = await app.request(path);
  expect(response.status).toBe(200);
  expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
  expect(await response.text()).toContain('<script type="module"');
});

test.each([
  // null when Bookie opens for guests
  ["production", "noindex"],
  ["staging", "noindex"],
  ["development", "noindex"],
] as const)(
  "in %s, tells search engines about public pages with %p",
  async (environment, expected) => {
    const app = appWithEnvironment(environment);
    for (const path of ["/", "/events/winter-concert"]) {
      const response = await app.request(path);
      expect(response.status).toBe(200);
      expect(response.headers.get("X-Robots-Tag")).toBe(expected);
    }
  },
);

test("sitemap follows publication changes and robots.txt allows public pages", async () => {
  const readSitemap = async () => {
    const response = await app.request("/sitemap.xml");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/xml");
    return response.text();
  };
  const before = await readSitemap();
  expect(before).toContain("<loc>https://tickets.example.test/</loc>");
  expect(before).toContain("<loc>https://tickets.example.test/events/winter-concert</loc>");
  expect(before).not.toMatch(/draft-concert|staff|checkout/);

  const { db } = database!;
  await db
    .update(performances)
    .set({ status: "published", firstPublishedAt: new Date("2026-01-01T00:00Z") })
    .where(eq(performances.id, draftId));
  expect(await readSitemap()).toContain(
    "<loc>https://tickets.example.test/events/draft-concert</loc>",
  );

  const robots = await app.request("/robots.txt");
  expect(robots.status).toBe(200);
  expect(await robots.text()).toBe(
    "User-agent: *\nAllow: /\nSitemap: https://tickets.example.test/sitemap.xml\n",
  );
});

test("shares a published Event's own image with its alt text", async () => {
  const { db } = database!;
  const show = await insertEvent(db, {
    slug: "pictured-concert",
    title: "Bildkonsert",
    venue: "Konserthuset",
    status: "published",
  });
  const fileId = await eventFiles(db, memoryStorage()).save(
    new Uint8Array([1, 2, 3]),
    "image/png",
    async (tx, fileId) => {
      await tx
        .update(events)
        .set({
          imageFileId: fileId,
          image: {
            contentType: "image/png",
            version: "v1abc",
            alt: "Kören på scen",
            credit: null,
            focalPoint: { x: 50, y: 50 },
            width: 1200,
            height: 800,
          },
        })
        .where(eq(events.id, show.eventId));
      return fileId;
    },
  );

  const html = await (await app.request("/events/pictured-concert")).text();
  expect(html).toContain(
    '<meta property="og:image" content="https://tickets.example.test/api/events/pictured-concert/image/v1abc" />',
  );
  expect(html).toContain('<meta property="og:image:alt" content="Kören på scen" />');
  expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />');
  expect(html).not.toContain(fileId);
});
