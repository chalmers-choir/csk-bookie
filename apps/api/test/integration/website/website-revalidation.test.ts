import { testImageStorage } from "../../support/image-storage";
import { afterAll, afterEach, beforeAll, expect, spyOn, test } from "bun:test";
import { createApp } from "~/app";
import { createHubMachineToken } from "~/auth/hub-machine-token";
import { readBookieAuth } from "~/auth/hub-sign-in";
import { createLocalSignIn, seedLocalStaff } from "~/auth/local-staff";
import { createStaffResolver } from "~/auth/sessions";
import { createPublicBooking } from "~/features/bookings/public-service";
import { createDiscounts } from "~/features/discounts/service";
import { createEventImages } from "~/features/event-images/service";
import { eventFiles } from "~/features/event-images/storage";
import { organizerEvent, organizerPerformance } from "~/features/events/organizer-contracts";
import { createOrganizerEvents } from "~/features/events/organizer-service";
import {
  createWebsiteRevalidation,
  readWebsiteConfig,
  websiteRevalidateScope,
} from "~/features/website/revalidation";
import { log } from "~/log";
import { insertEvent } from "../../support/fixtures";
import { ordinaryPrice } from "../../support/pricing-fixtures";
import { createTestDatabase } from "../../support/test-db";

const issuer = "https://hub.example/api/auth";
const tokenEndpoint = `${issuer}/oauth2/token`;
const clientId = "bookie";
const clientSecret = "test-client-secret";
const websiteUrl = "https://website.example";
const receiver = `${websiteUrl}/api/revalidate/concerts`;
const staffEvents = "/api/staff/events";
const now = new Date("2027-04-01T12:00:00Z");

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let app: ReturnType<typeof createApp>;
let organizerAuth: Record<string, string>;
let tokenClock = Date.now();
let issuedTokens = 0;
const tokenRequests: Array<{ authorization: string | null; form: URLSearchParams }> = [];
const revalidations: Array<{ method: string; authorization: string | null; body: string }> = [];
/** What the stubbed CSK Hub and website answer next; each answer is used once. */
const hubAnswers: Array<() => Response> = [];
const websiteAnswers: Array<() => Response> = [];
const scheduled: Promise<unknown>[] = [];

function readWebsite(env: NodeJS.ProcessEnv) {
  return readWebsiteConfig(env, readBookieAuth(env).config);
}

async function stubFetch(
  href: string,
  options: { method?: string; headers?: HeadersInit; body?: unknown },
) {
  if (href === `${issuer}/.well-known/openid-configuration`) {
    return Response.json({ issuer, token_endpoint: tokenEndpoint, jwks_uri: `${issuer}/jwks` });
  }
  if (href === tokenEndpoint) {
    tokenRequests.push({
      authorization: new Headers(options.headers).get("authorization"),
      form: new URLSearchParams(String(options.body)),
    });
    const answer = hubAnswers.shift();
    if (answer) return answer();
    return Response.json({
      access_token: `website-token-${++issuedTokens}`,
      token_type: "Bearer",
      expires_in: 300,
      scope: websiteRevalidateScope,
    });
  }
  if (href === receiver) {
    revalidations.push({
      method: options.method ?? "GET",
      authorization: new Headers(options.headers).get("authorization"),
      body: options.body ? String(options.body) : "",
    });
    return websiteAnswers.shift()?.() ?? new Response(null, { status: 204 });
  }
  throw new Error(`Unexpected request to ${href}`);
}

beforeAll(async () => {
  database = await createTestDatabase();
  const { db } = database;
  await insertEvent(db, { slug: "winter-concert", title: "Winter concert", venue: "Hall" });
  await seedLocalStaff(db);
  const env = {
    NODE_ENV: "test",
    ENVIRONMENT: "test",
    APP_ORIGIN: "http://127.0.0.1:5174",
    OIDC_ISSUER: issuer,
    OIDC_CLIENT_ID: clientId,
    OIDC_CLIENT_SECRET: clientSecret,
    COOKIE_SECRET: "unit-test-cookie-secret".repeat(2),
    CHOIR_WEBSITE_URL: websiteUrl,
  };
  const hub = readBookieAuth(env).config!;
  const website = readWebsiteConfig(env, hub)!;
  const revalidation = createWebsiteRevalidation(website, {
    token: createHubMachineToken(
      hub,
      { scope: websiteRevalidateScope, resource: website.resource },
      { fetch: stubFetch, now: () => tokenClock },
    ),
    fetch: stubFetch,
    schedule: (task) => scheduled.push(task),
    retryDelaysMs: [0, 0],
  });
  const onWebsiteChange = revalidation.notify;
  const organizerEvents = createOrganizerEvents(db, { clock: () => now, onWebsiteChange });
  app = createApp({
    reserveBooking: createPublicBooking(db, () => now),
    organizerEvents,
    eventImages: createEventImages(db, eventFiles(db, testImageStorage()), { onWebsiteChange }),
    discounts: createDiscounts(db),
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

afterEach(() => {
  hubAnswers.length = 0;
  websiteAnswers.length = 0;
});

function send(method: string, path: string, body?: unknown) {
  return app.request(path, {
    method,
    headers:
      body === undefined ? organizerAuth : { ...organizerAuth, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** Runs one Organizer write and returns its status and the revalidations it caused. */
async function write(request: () => Response | Promise<Response>) {
  const before = revalidations.length;
  const response = await request();
  await Promise.all(scheduled.splice(0));
  return { status: response.status, response, calls: revalidations.slice(before) };
}

async function expectRevalidations(count: number, request: () => Response | Promise<Response>) {
  const result = await write(request);
  expect(result.status).toBeLessThan(300);
  expect(result.calls).toHaveLength(count);
  return result.response;
}

let slugCount = 0;
async function newShow() {
  const created = await send("POST", staffEvents, {
    slug: `concert-${++slugCount}`,
    title: "Vårkonsert",
    summary: "Körmusik i vår.",
    body: "En kväll med körmusik.",
    priceClasses: [ordinaryPrice()],
    currency: "SEK",
    venue: "Concert Hall",
    address: "Götaplatsen 8, Göteborg",
  });
  expect(created.status).toBe(201);
  const event = organizerEvent.parse(await created.json());
  return { event, performance: await addPerformance(event.id) };
}

async function addPerformance(eventId: string) {
  const added = await send("POST", `${staffEvents}/${eventId}/performances`, {
    schedule: {
      timeZone: "Europe/Stockholm",
      startsAtLocal: "2027-04-02T19:00",
      bookingOpensAtLocal: null,
      bookingClosesAtLocal: null,
    },
    capacity: 10,
  });
  expect(added.status).toBe(201);
  return organizerPerformance.parse(await added.json());
}

function uploadImage(eventId: string, kind: "image" | "poster" = "image") {
  return async () => {
    const form = new FormData();
    const file = Bun.file(new URL("../../fixtures/images/photo.png", import.meta.url));
    form.set("file", new File([await file.bytes()], "photo.png"));
    if (kind === "image") form.set("alt", "Kören");
    return app.request(`${staffEvents}/${eventId}/${kind}`, {
      method: "PUT",
      headers: organizerAuth,
      body: form,
    });
  };
}

test("changes to a draft Event don't call the website", async () => {
  const { event, performance } = await newShow();
  await expectRevalidations(0, () =>
    send("PATCH", `${staffEvents}/${event.id}`, { title: "Ny titel" }),
  );
  await expectRevalidations(0, () =>
    send("PATCH", `/api/staff/performances/${performance.id}`, { capacity: 20 }),
  );
  await expectRevalidations(0, uploadImage(event.id));
  await expectRevalidations(0, () => addPerformance(event.id).then(() => new Response()));
});

test("each change the website shows calls it once, after the change commits", async () => {
  const { event, performance } = await newShow();
  const [call] = (
    await write(() => send("POST", `/api/staff/performances/${performance.id}/publish`))
  ).calls;
  expect(call).toEqual({ method: "POST", authorization: expect.any(String), body: "" });

  await expectRevalidations(1, () =>
    send("PATCH", `${staffEvents}/${event.id}`, { summary: "Ny sammanfattning." }),
  );
  await expectRevalidations(1, () =>
    send("PATCH", `/api/staff/performances/${performance.id}`, {
      locationOverride: { venue: "Kårhuset", address: "Chalmersplatsen 1, Göteborg" },
    }),
  );
  await expectRevalidations(1, uploadImage(event.id));
  await expectRevalidations(1, () =>
    send("PATCH", `${staffEvents}/${event.id}/image`, { credit: "Anna Foto" }),
  );
  await expectRevalidations(1, () => send("DELETE", `${staffEvents}/${event.id}/image`));
  await expectRevalidations(1, uploadImage(event.id, "poster"));
  await expectRevalidations(1, () => send("DELETE", `${staffEvents}/${event.id}/poster`));
  await expectRevalidations(0, () =>
    send("POST", `/api/staff/performances/${performance.id}/pause`),
  );
  await expectRevalidations(0, () =>
    send("POST", `${staffEvents}/${event.id}/discounts/price-classes`, {
      name: "Körmedlem",
      priceMinor: 0,
    }),
  );
  await expectRevalidations(1, () =>
    send("POST", `/api/staff/performances/${performance.id}/unpublish`),
  );

  const second = await addPerformance(event.id);
  await expectRevalidations(1, () =>
    send("POST", `${staffEvents}/${event.id}/publish`, {
      performanceIds: [performance.id, second.id],
    }),
  );
});

test("a write that changes nothing the website shows doesn't call it", async () => {
  const { event, performance } = await newShow();
  await expectRevalidations(1, () =>
    send("POST", `/api/staff/performances/${performance.id}/publish`),
  );
  await expectRevalidations(0, () =>
    send("POST", `/api/staff/performances/${performance.id}/publish`),
  );
  await expectRevalidations(0, () =>
    send("POST", `${staffEvents}/${event.id}/publish`, { performanceIds: [performance.id] }),
  );
  await expectRevalidations(0, () =>
    send("PATCH", `${staffEvents}/${event.id}`, { summary: "Körmusik i vår." }),
  );
  await expectRevalidations(0, () =>
    send("PATCH", `${staffEvents}/${event.id}`, { allowReservations: true }),
  );
  await expectRevalidations(0, () =>
    send("PATCH", `/api/staff/performances/${performance.id}`, { capacity: 20 }),
  );
  await expectRevalidations(1, uploadImage(event.id));
  await expectRevalidations(0, () =>
    send("PATCH", `${staffEvents}/${event.id}/image`, { alt: "Kören" }),
  );
});

test("a refused change doesn't call the website", async () => {
  const { event, performance } = await newShow();
  await expectRevalidations(1, () =>
    send("POST", `/api/staff/performances/${performance.id}/publish`),
  );
  const refused = await write(() => send("PATCH", `${staffEvents}/${event.id}`, { title: " " }));
  expect(refused.status).toBe(409);
  expect(refused.calls).toEqual([]);
});

test("Bookie asks CSK Hub for a website token and reuses it until shortly before it expires", async () => {
  tokenClock = Date.now();
  const { performance } = await newShow();
  const requestsBefore = tokenRequests.length;
  const publish = await write(() =>
    send("POST", `/api/staff/performances/${performance.id}/publish`),
  );
  const unpublish = await write(() =>
    send("POST", `/api/staff/performances/${performance.id}/unpublish`),
  );

  const requested = tokenRequests.slice(requestsBefore);
  // The first test fetched the token that these calls reuse.
  expect(requested).toEqual([]);
  const token = publish.calls[0]?.authorization;
  expect(token).toStartWith("Bearer website-token-");
  expect(unpublish.calls[0]?.authorization).toBe(token!);

  tokenClock += 250 * 1000;
  const republish = await write(() =>
    send("POST", `/api/staff/performances/${performance.id}/publish`),
  );
  expect(republish.calls[0]?.authorization).not.toBe(token!);

  const [request] = tokenRequests.slice(requestsBefore);
  const credentials = Buffer.from(request!.authorization!.replace(/^Basic /, ""), "base64");
  expect(String(credentials).split(":").map(decodeURIComponent)).toEqual([clientId, clientSecret]);
  expect(Object.fromEntries(request!.form)).toEqual({
    grant_type: "client_credentials",
    scope: "api:website.revalidate",
    resource: websiteUrl,
  });
});

test("a failing website or CSK Hub never fails the Organizer's write", async () => {
  const errors = spyOn(log, "error").mockImplementation(() => {});
  try {
    const { event, performance } = await newShow();
    websiteAnswers.push(() => new Response(null, { status: 503 }));
    const retried = await write(() =>
      send("POST", `/api/staff/performances/${performance.id}/publish`),
    );
    expect(retried.status).toBe(200);
    expect(retried.calls).toHaveLength(2);
    expect(errors).not.toHaveBeenCalled();

    for (let attempt = 0; attempt < 3; attempt++) {
      websiteAnswers.push(() => new Response(null, { status: 500 }));
    }
    const failed = await write(() =>
      send("PATCH", `${staffEvents}/${event.id}`, { title: "Ny titel" }),
    );
    expect(failed.status).toBe(200);
    expect(failed.calls).toHaveLength(3);
    expect(errors).toHaveBeenCalledTimes(1);

    tokenClock += 3600 * 1000;
    for (let attempt = 0; attempt < 3; attempt++) {
      hubAnswers.push(() => Response.json({ error: "invalid_scope" }, { status: 400 }));
    }
    const hubDown = await write(() =>
      send("PATCH", `${staffEvents}/${event.id}`, { title: "Annan titel" }),
    );
    expect(hubDown.status).toBe(200);
    expect(hubDown.calls).toEqual([]);
    expect(errors).toHaveBeenCalledTimes(2);
  } finally {
    errors.mockRestore();
  }
});

test("without CHOIR_WEBSITE_URL or Hub sign-in the website call is turned off", () => {
  expect(readWebsite({ NODE_ENV: "test" })).toBeUndefined();
  // Without Bookie's Hub client there is no token to call with, so the call is off.
  expect(readWebsite({ NODE_ENV: "test", CHOIR_WEBSITE_URL: websiteUrl })).toBeUndefined();
  expect(
    readWebsite({
      CHOIR_WEBSITE_URL: "https://website.example/",
      OIDC_ISSUER: issuer,
      OIDC_CLIENT_ID: clientId,
      OIDC_CLIENT_SECRET: clientSecret,
      COOKIE_SECRET: "unit-test-cookie-secret".repeat(2),
      NODE_ENV: "test",
      ENVIRONMENT: "test",
      APP_ORIGIN: "http://127.0.0.1:5174",
    }),
  ).toEqual({
    receiver,
    resource: websiteUrl,
    hub: expect.objectContaining({ expectedIssuer: issuer }),
  });
});
