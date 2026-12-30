import { testImageStorage } from "../../support/image-storage";
import { afterAll, afterEach, beforeAll, expect, spyOn, test } from "bun:test";
import { createApp } from "~/app";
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
import { createWebsiteConcerts } from "~/features/website/service";
import { websiteConcert, type WebsiteConcert } from "~/features/website/contracts";
import { insertEvent } from "../../support/fixtures";
import { ordinaryPrice } from "../../support/pricing-fixtures";
import { createTestDatabase } from "../../support/test-db";

const issuer = "https://hub.example/api/auth";
const tokenEndpoint = `${issuer}/oauth2/token`;
const clientId = "bookie-service";
const clientSecret = "fixture-service-secret";
const websiteUrl = "https://website.example";
const receiver = `${websiteUrl}/api/revalidate/concerts/`;
const staffEvents = "/api/staff/events";
const now = new Date("2027-04-01T12:00:00Z");

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let app: ReturnType<typeof createApp>;
let organizerAuth: Record<string, string>;
let issuedTokens = 0;
const tokenRequests: Array<{ authorization: string | null; form: URLSearchParams }> = [];
const revalidations: Array<{ method: string; authorization: string | null; body: string }> = [];
const observedConcerts: WebsiteConcert[][] = [];
/** What the stubbed CSK Hub and website answer next; each answer is used once. */
const hubAnswers: Array<() => Response> = [];
const websiteAnswers: Array<() => Response> = [];
const scheduled: Promise<unknown>[] = [];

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
    const answer = websiteAnswers.shift()?.() ?? new Response(null, { status: 204 });
    if (answer.status === 204) {
      // Read the real public feed on the simulated receiver's successful refresh.
      const feed = await app.request("/api/website/concerts");
      if (!feed.ok) throw Error("Public feed unavailable");
      observedConcerts.push(websiteConcert.array().parse(await feed.json()));
    }
    return answer;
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
    OIDC_CLIENT_ID: "bookie-login",
    OIDC_CLIENT_SECRET: "fixture-login-secret",
    API_CLIENT_ID: clientId,
    API_CLIENT_SECRET: clientSecret,
    COOKIE_SECRET: "unit-test-cookie-secret".repeat(2),
    CHOIR_WEBSITE_URL: websiteUrl,
  };
  const website = readWebsiteConfig(env)!;
  const revalidation = createWebsiteRevalidation(website, {
    fetch: stubFetch,
    schedule: (task) => scheduled.push(task),
    retryDelaysMs: [0, 0],
  });
  const onWebsiteChange = revalidation.notify;
  const organizerEvents = createOrganizerEvents(db, { clock: () => now, onWebsiteChange });
  app = createApp({
    reserveBooking: createPublicBooking(db, () => now),
    organizerEvents,
    websiteConcerts: createWebsiteConcerts(db),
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
  expect(observedConcerts.at(-1)?.find(({ slug }) => slug === event.slug)).toMatchObject({
    title: event.title,
  });

  await expectRevalidations(1, () =>
    send("PATCH", `${staffEvents}/${event.id}`, { summary: "Ny sammanfattning." }),
  );
  expect(observedConcerts.at(-1)?.find(({ slug }) => slug === event.slug)).toMatchObject({
    summary: "Ny sammanfattning.",
  });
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

test("Bookie reuses the dedicated website token; a 401 is not retried and a later write obtains a new token", async () => {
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

  // The shared client clears its token after an authenticated POST receives 401.
  websiteAnswers.push(() => new Response(null, { status: 401 }));
  const republish = await write(() =>
    send("POST", `/api/staff/performances/${performance.id}/publish`),
  );
  expect(republish.calls).toHaveLength(1);
  expect(republish.calls[0]?.authorization).toBe(token!);
  const refresh = await write(() =>
    send("POST", `/api/staff/performances/${performance.id}/unpublish`),
  );
  expect(refresh.calls).toHaveLength(1);
  expect(refresh.calls[0]?.authorization).not.toBe(token!);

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

    // Invalidate the cached service token. A 401 is not retried, and the next write attempts
    // one new grant; even a refused grant does not fail the Organizer's transaction.
    websiteAnswers.push(() => new Response(null, { status: 401 }));
    const denied = await write(() =>
      send("PATCH", `${staffEvents}/${event.id}`, { title: "Annan titel" }),
    );
    expect(denied.status).toBe(200);
    expect(denied.calls).toHaveLength(1);
    expect(errors).toHaveBeenCalledTimes(2);
    expect(errors).toHaveBeenLastCalledWith("website.revalidation_failed", {
      reason: "unexpected_status",
      status: 401,
    });

    const requestsBefore = tokenRequests.length;
    hubAnswers.push(() => Response.json({ error: "invalid_scope" }, { status: 400 }));
    const hubDown = await write(() =>
      send("PATCH", `${staffEvents}/${event.id}`, { title: "Ny annan titel" }),
    );
    expect(hubDown.status).toBe(200);
    expect(hubDown.calls).toHaveLength(0);
    expect(tokenRequests.length - requestsBefore).toBe(1);
    expect(errors).toHaveBeenCalledTimes(3);
    expect(errors).toHaveBeenLastCalledWith("website.revalidation_failed", {
      reason: "request_failed",
    });
  } finally {
    errors.mockRestore();
  }
});

test("without the target or dedicated service credentials website revalidation is off", () => {
  expect(readWebsiteConfig({ NODE_ENV: "test" })).toBeUndefined();
  expect(
    readWebsiteConfig({
      NODE_ENV: "test",
      CHOIR_WEBSITE_URL: websiteUrl,
      OIDC_ISSUER: issuer,
      OIDC_CLIENT_ID: "bookie-login",
      OIDC_CLIENT_SECRET: "fixture-login-secret",
    }),
  ).toBeUndefined();
  expect(
    readWebsiteConfig({
      CHOIR_WEBSITE_URL: "https://website.example/",
      OIDC_ISSUER: issuer,
      API_CLIENT_ID: clientId,
      API_CLIENT_SECRET: clientSecret,
      NODE_ENV: "test",
      ENVIRONMENT: "test",
      APP_ORIGIN: "http://127.0.0.1:5174",
    }),
  ).toEqual({
    issuer,
    resource: websiteUrl,
    scope: websiteRevalidateScope,
    clientId,
    clientSecret,
  });
});
