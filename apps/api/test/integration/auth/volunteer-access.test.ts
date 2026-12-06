import { ordinaryLine } from "../../support/pricing-fixtures";
import { afterAll, beforeAll, beforeEach, expect, spyOn, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import { createApp } from "~/app";
import { createLocalSignIn, seedLocalStaff } from "~/auth/local-staff";
import { createStaffResolver, issueStaffSession } from "~/auth/sessions";
import { authorizeStaff } from "~/auth/staff";
import { staffActors, staffEventGrants, staffSessions } from "~/auth/tables";
import { createVolunteerAccess, volunteerGrantLifetimeMs } from "~/auth/volunteer-access";
import { createPublicBooking } from "~/features/bookings/public-service";
import { bookings, tickets } from "~/features/bookings/tables";
import { ticketCheckIns } from "~/features/door/tables";
import { performances } from "~/features/events/tables";
import { createRuntime } from "~/runtime";
import { insertEvent } from "../../support/fixtures";
import { createTestDatabase } from "../../support/test-db";

const codePattern = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/;

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let now: Date;
let cutoff: Date;
let assignedEventId: string;
let assignedPerformanceId: string;
let otherPerformanceId: string;
let organizer: Record<string, string>;
let door: Record<string, string>;

function buildApp(signInLimit?: { limit: number; windowMs: number }) {
  const { db } = database;
  const clock = () => now;
  const resolveStaffActor = createStaffResolver(db, { now: clock });
  const target = createApp({
    reserveBooking: createPublicBooking(db),
    resolveStaffActor,
    localSignIn: createLocalSignIn(db),
    volunteerAccess: createVolunteerAccess(db, { now: clock }),
    signInLimit,
  });
  target.get("/test/events/:eventId", async (c) => {
    const access = authorizeStaff(await resolveStaffActor(c.req.raw.headers), {
      performanceId: c.req.param("eventId"),
    });
    if ("actor" in access) return c.json({ actorId: access.actor.id });
    return c.json({ code: access.code }, access.status);
  });
  return target;
}

let app: ReturnType<typeof buildApp>;

beforeAll(async () => {
  database = await createTestDatabase();
  const { db } = database;
  const assigned = await insertEvent(db, {
    slug: "winter-concert",
    title: "Winter Concert",
    venue: "Hall",
    status: "published",
  });
  const other = await insertEvent(db, {
    slug: "other-event",
    title: "Other",
    venue: "Hall",
    status: "published",
  });
  assignedEventId = assigned.eventId;
  assignedPerformanceId = assigned.id;
  otherPerformanceId = other.id;
  cutoff = new Date(assigned.startsAt.getTime() + volunteerGrantLifetimeMs);
  await seedLocalStaff(db);

  app = buildApp();
  organizer = await devSession("organizer");
  door = await devSession("door");
}, 30_000);

beforeEach(() => {
  now = new Date("2027-02-12T12:00:00Z");
});

afterAll(async () => {
  await database?.close();
});

/** A seeded staff session that outlives the test clock. */
async function devSession(role: "organizer" | "door") {
  const [actor] = await database.db
    .select({ id: staffActors.id, grantId: staffEventGrants.id })
    .from(staffActors)
    .leftJoin(staffEventGrants, eq(staffEventGrants.actorId, staffActors.id))
    .where(and(eq(staffActors.providerSubject, role), eq(staffActors.role, role)));
  const token = await issueStaffSession(database.db, {
    actorId: actor!.id,
    grantId: role === "door" ? actor!.grantId : null,
    expiresAt: new Date("2100-01-01T00:00:00Z"),
  });
  return { authorization: `Bearer ${token}` };
}

function post(path: string, headers: Record<string, string>, body?: unknown, target = app) {
  return target.request(path, {
    method: "POST",
    headers: { ...headers, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function issueGrant(displayName = "Alex Volunteer") {
  const response = await post("/api/staff/door-staff-grants", organizer, {
    eventId: assignedEventId,
    performanceIds: [assignedPerformanceId],
    displayName,
  });
  expect(response.status).toBe(201);
  expect(response.headers.get("cache-control")).toBe("no-store");
  return (await response.json()) as { grant: { id: string; expiresAt: string }; code: string };
}

function signIn(code: string, transport: "bearer" | "cookie", target = app) {
  return post("/api/staff/sign-in", {}, { code, transport }, target);
}

async function bearer(code: string) {
  const response = await signIn(code, "bearer");
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.role).toBe("door");
  return { authorization: `Bearer ${body.token}` };
}

async function cookie(code: string) {
  const response = await signIn(code, "cookie");
  expect(response.status).toBe(200);
  const setCookie = response.headers.get("set-cookie") ?? "";
  expect(setCookie).toContain("HttpOnly");
  expect(setCookie).toContain("SameSite=Strict");
  expect(setCookie).toContain("Path=/api/staff");
  expect(await response.json()).toEqual({ role: "door" });
  return { cookie: setCookie.split(";")[0]! };
}

async function sessionStatus(headers: Record<string, string>) {
  return (await app.request("/api/staff/session", { headers })).status;
}

test("Vercel Preview accepts a Volunteer sign-in code without Hub configuration", async () => {
  const show = await insertEvent(database.db, {
    slug: "preview-concert",
    title: "Preview Concert",
    venue: "Hall",
    status: "published",
    startsAt: new Date(Date.now() + 60 * 60 * 1000),
  });
  const grant = await createVolunteerAccess(database.db).issue(show.eventId, "Preview Volunteer", [
    show.id,
  ]);
  if (grant.status !== 201) throw new Error("Could not issue a Preview Volunteer sign-in code");
  const preview = createRuntime({
    DATABASE_URL: database.url,
    NODE_ENV: "production",
    VERCEL_ENV: "preview",
    BOOKIE_HUB_CLIENT_ID: "inherited-client-id",
    BOOKIE_HUB_CLIENT_SECRET: "inherited-client-secret",
  });

  try {
    const hub = await preview.app.request("/api/staff/hub");
    expect(hub.status).toBe(200);
    expect(await hub.json()).toEqual({ enabled: false });
    expect((await preview.app.request("/api/staff/hub/sign-in")).status).toBe(404);
    const response = await preview.app.request("https://preview.bookie.example/api/staff/sign-in", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: grant.code, transport: "cookie" }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ role: "door" });

    const setCookie = response.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("Secure");
    const cookie = setCookie.split(";")[0]!;
    const session = await preview.app.request("/api/staff/session", { headers: { cookie } });
    expect(session.status).toBe(200);
    expect(await session.json()).toMatchObject({ role: "door" });
  } finally {
    await preview.close();
  }
});

test("an Organizer issues a named grant whose code is shown once and stored only as a digest", async () => {
  const { grant, code } = await issueGrant("Sam Volunteer");

  expect(code).toMatch(codePattern);
  expect(grant).toMatchObject({
    eventId: assignedEventId,
    performanceIds: [assignedPerformanceId],
    displayName: "Sam Volunteer",
    status: "active",
    expiresAt: cutoff.toISOString(),
    revokedAt: null,
  });

  const list = await app.request(`/api/staff/door-staff-grants?eventId=${assignedEventId}`, {
    headers: organizer,
  });
  expect(list.status).toBe(200);
  const listed = await list.json();
  expect(listed).toContainEqual(grant);
  expect(JSON.stringify(listed)).not.toContain(code);

  const [stored] = await database.db
    .select()
    .from(staffEventGrants)
    .where(eq(staffEventGrants.id, grant.id));
  expect(stored?.codeDigest).toMatch(/^[a-f0-9]{64}$/);
  expect(JSON.stringify(stored)).not.toContain(code.replaceAll("-", ""));
});

test("a code signs in on web and iPhone, and the newest sign-in replaces the other session", async () => {
  const { code } = await issueGrant();

  const web = await cookie(code);
  expect(await sessionStatus(web)).toBe(200);
  const iphone = await bearer(code.toLowerCase().replaceAll("-", " "));
  expect(await sessionStatus(iphone)).toBe(200);
  expect(await sessionStatus(web)).toBe(401);

  const webAgain = await cookie(code);
  expect(await sessionStatus(webAgain)).toBe(200);
  expect(await sessionStatus(iphone)).toBe(401);
});

test("sign-out ends the session and leaves the code reusable", async () => {
  const { code } = await issueGrant();
  const session = await bearer(code);

  const signOut = await post("/api/staff/sign-out", session);
  expect(signOut.status).toBe(204);
  expect(await sessionStatus(session)).toBe(401);

  const cookieSession = await cookie(code);
  const cookieSignOut = await post("/api/staff/sign-out", cookieSession);
  expect(cookieSignOut.status).toBe(204);
  expect(cookieSignOut.headers.get("set-cookie")).toContain("Max-Age=0");
  expect(await sessionStatus(cookieSession)).toBe(401);

  expect(await sessionStatus(await bearer(code))).toBe(200);
});

test("concurrent sign-ins with one code leave exactly one active session", async () => {
  const { grant, code } = await issueGrant();

  const responses = await Promise.all(Array.from({ length: 5 }, () => signIn(code, "bearer")));
  expect(responses.every((response) => response.status === 200)).toBe(true);
  const tokens = await Promise.all(
    responses.map(async (response) => (await response.json()).token),
  );
  const statuses = await Promise.all(
    tokens.map((token) => sessionStatus({ authorization: `Bearer ${token}` })),
  );
  expect(statuses.filter((status) => status === 200)).toHaveLength(1);
  const sessions = await database.db
    .select()
    .from(staffSessions)
    .where(eq(staffSessions.grantId, grant.id));
  expect(sessions).toHaveLength(1);
});

test("the code and session stop working at the exact cutoff", async () => {
  const { code } = await issueGrant();
  now = new Date(cutoff.getTime() - 1);
  const session = await bearer(code);
  expect(await sessionStatus(session)).toBe(200);

  now = cutoff;
  expect(await sessionStatus(session)).toBe(401);
  const late = await signIn(code, "bearer");
  expect(late.status).toBe(401);
  expect(await late.json()).toEqual({ code: "SIGN_IN_CODE_INVALID" });
});

test("rotation invalidates the old code and session but keeps the grant, cutoff and actor", async () => {
  const { grant, code } = await issueGrant();
  const session = await bearer(code);
  const path = `/test/events/${assignedPerformanceId}`;
  const { actorId } = await (await app.request(path, { headers: session })).json();

  const rotated = await post(`/api/staff/door-staff-grants/${grant.id}/rotate`, organizer);
  expect(rotated.status).toBe(200);
  expect(rotated.headers.get("cache-control")).toBe("no-store");
  const body = await rotated.json();
  expect(body.code).toMatch(codePattern);
  expect(body.code).not.toBe(code);
  expect(body.grant).toEqual(grant);

  expect(await sessionStatus(session)).toBe(401);
  expect((await signIn(code, "bearer")).status).toBe(401);
  const next = await bearer(body.code);
  expect(await (await app.request(path, { headers: next })).json()).toEqual({ actorId });
});

test("revocation denies the next request and keeps past payment and check-in attribution", async () => {
  const { db } = database;
  const { grant, code } = await issueGrant();
  const session = await bearer(code);
  const path = `/test/events/${assignedPerformanceId}`;
  const { actorId } = await (await app.request(path, { headers: session })).json();
  const [booking] = await db
    .insert(bookings)
    .values({
      performanceId: assignedPerformanceId,
      reference: "VOLUNTEER-1",
      bookerName: "Guest",
      bookerEmail: "guest@example.com",
      lines: [ordinaryLine()],
      currency: "SEK",
      paidAt: now,
      paidByUserId: actorId,
    })
    .returning();
  const [ticket] = await db
    .insert(tickets)
    .values({
      bookingId: booking!.id,
      priceClassName: "Ordinary",
      scanCode: "volunteer-scan",
      number: 1,
    })
    .returning();
  await db.insert(ticketCheckIns).values({
    performanceId: assignedPerformanceId,
    bookingId: booking!.id,
    ticketId: ticket!.id,
    checkedInAt: now,
    checkedInByUserId: actorId,
  });

  const revoked = await post(`/api/staff/door-staff-grants/${grant.id}/revoke`, organizer);
  expect(revoked.status).toBe(200);
  const revokedGrant = await revoked.json();
  expect(revokedGrant).toMatchObject({ id: grant.id, status: "revoked" });
  expect(revokedGrant.revokedAt).toBe(now.toISOString());

  expect((await app.request(path, { headers: session })).status).toBe(401);
  expect((await signIn(code, "bearer")).status).toBe(401);
  const rotate = await post(`/api/staff/door-staff-grants/${grant.id}/rotate`, organizer);
  expect(rotate.status).toBe(409);
  expect(await rotate.json()).toEqual({ code: "DOOR_STAFF_GRANT_INACTIVE" });

  const [recorded] = await db.select().from(bookings).where(eq(bookings.id, booking!.id));
  const [checkIn] = await db
    .select()
    .from(ticketCheckIns)
    .where(eq(ticketCheckIns.ticketId, ticket!.id));
  expect(recorded?.paidByUserId).toBe(actorId);
  expect(checkIn?.checkedInByUserId).toBe(actorId);
});

test("a sign-in racing revocation never leaves a usable session", async () => {
  for (let round = 0; round < 5; round++) {
    const { grant, code } = await issueGrant();
    const [signInResponse] = await Promise.all([
      signIn(code, "bearer"),
      post(`/api/staff/door-staff-grants/${grant.id}/revoke`, organizer),
    ]);
    if (signInResponse.status === 200) {
      const { token } = await signInResponse.json();
      expect(await sessionStatus({ authorization: `Bearer ${token}` })).toBe(401);
    } else {
      expect(signInResponse.status).toBe(401);
    }
    const sessions = await database.db
      .select()
      .from(staffSessions)
      .where(eq(staffSessions.grantId, grant.id));
    expect(sessions).toHaveLength(0);
  }
});

test("rotation is rejected once the grant has expired", async () => {
  const { grant } = await issueGrant();
  now = cutoff;
  const response = await post(`/api/staff/door-staff-grants/${grant.id}/rotate`, organizer);
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ code: "DOOR_STAFF_GRANT_INACTIVE" });
});

test("a volunteer code never yields an Organizer session", async () => {
  const { code } = await issueGrant();
  const session = await bearer(code);
  expect(await (await app.request("/api/staff/session", { headers: session })).json()).toEqual({
    role: "door",
    staffId: expect.any(String),
  });
});

test("a volunteer session is limited to its Event and cannot manage grants", async () => {
  const { grant, code } = await issueGrant();
  const session = await bearer(code);

  expect(
    (await app.request(`/test/events/${assignedPerformanceId}`, { headers: session })).status,
  ).toBe(200);
  expect(
    (await app.request(`/test/events/${otherPerformanceId}`, { headers: session })).status,
  ).toBe(403);
  for (const headers of [session, door]) {
    const attempts = [
      post("/api/staff/door-staff-grants", headers, {
        eventId: assignedEventId,
        performanceIds: [assignedPerformanceId],
        displayName: "X",
      }),
      post(`/api/staff/door-staff-grants/${grant.id}/rotate`, headers),
      post(`/api/staff/door-staff-grants/${grant.id}/revoke`, headers),
      app.request(`/api/staff/door-staff-grants?eventId=${assignedEventId}`, { headers }),
    ];
    for (const response of await Promise.all(attempts)) {
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ code: "STAFF_ACCESS_DENIED" });
    }
  }
  const anonymous = await post(`/api/staff/door-staff-grants/${grant.id}/revoke`, {});
  expect(anonymous.status).toBe(401);
});

test("issuance rejects unknown Events, ended Events and blank names", async () => {
  const unknown = await post("/api/staff/door-staff-grants", organizer, {
    eventId: crypto.randomUUID(),
    performanceIds: [assignedPerformanceId],
    displayName: "Alex",
  });
  expect(unknown.status).toBe(404);
  expect(await unknown.json()).toEqual({ code: "EVENT_NOT_FOUND" });

  const blank = await post("/api/staff/door-staff-grants", organizer, {
    eventId: assignedEventId,
    performanceIds: [assignedPerformanceId],
    displayName: "   ",
  });
  expect(blank.status).toBe(400);

  now = cutoff;
  const ended = await post("/api/staff/door-staff-grants", organizer, {
    eventId: assignedEventId,
    performanceIds: [assignedPerformanceId],
    displayName: "Alex",
  });
  expect(ended.status).toBe(409);
  expect(await ended.json()).toEqual({ code: "EVENT_ACCESS_ENDED" });

  const missing = await post(
    `/api/staff/door-staff-grants/${crypto.randomUUID()}/revoke`,
    organizer,
  );
  expect(missing.status).toBe(404);
  expect(await missing.json()).toEqual({ code: "DOOR_STAFF_GRANT_NOT_FOUND" });
});

test("failed sign-ins are rate limited without logging the submitted code", async () => {
  const limited = buildApp({ limit: 3, windowMs: 60_000 });
  const { code } = await issueGrant();
  const logs = [spyOn(console, "log"), spyOn(console, "warn"), spyOn(console, "error")];
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const response = await signIn("AAAA-AAAA-AAAA-AAAA", "bearer", limited);
      expect(response.status).toBe(401);
    }
    const blocked = await signIn(code, "bearer", limited);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBeTruthy();
    expect(await blocked.json()).toEqual({ code: "SIGN_IN_RATE_LIMITED" });

    for (const spy of logs) {
      for (const call of spy.mock.calls) {
        expect(JSON.stringify(call)).not.toContain("AAAA");
        expect(JSON.stringify(call)).not.toContain(code.slice(0, 4));
      }
    }
  } finally {
    for (const spy of logs) spy.mockRestore();
  }
});

test("assignment changes affect the signed-in volunteer and each Performance uses its live cutoff", async () => {
  const { db } = database;
  const [first] = await db
    .select()
    .from(performances)
    .where(eq(performances.id, assignedPerformanceId));
  const [second] = await db
    .insert(performances)
    .values({
      eventId: first!.eventId,
      venue: "Second hall",
      startsAt: new Date("2027-02-13T18:00:00Z"),
      timeZone: first!.timeZone,
      capacity: 10,
      status: "published",
      firstPublishedAt: now,
    })
    .returning();
  const issue = await post("/api/staff/door-staff-grants", organizer, {
    eventId: assignedEventId,
    displayName: "Multi Performance",
    performanceIds: [assignedPerformanceId, second!.id],
  });
  expect(issue.status).toBe(201);
  const { grant, code } = await issue.json();
  const login = await post("/api/staff/sign-in", {}, { code, transport: "bearer" });
  const { token } = await login.json();
  const access = (id: string) =>
    app.request(`/test/events/${id}`, { headers: { authorization: `Bearer ${token}` } });
  const edit = (performanceIds: string[]) =>
    app.request(`/api/staff/door-staff-grants/${grant.id}`, {
      method: "PATCH",
      headers: { ...organizer, "content-type": "application/json" },
      body: JSON.stringify({ performanceIds }),
    });
  expect((await access(assignedPerformanceId)).status).toBe(200);
  expect((await access(second!.id)).status).toBe(200);
  expect((await edit([otherPerformanceId])).status).toBe(400);
  expect((await edit([second!.id])).status).toBe(200);
  expect((await access(assignedPerformanceId)).status).toBe(403);
  expect((await access(second!.id)).status).toBe(200);
  expect((await edit([assignedPerformanceId, second!.id])).status).toBe(200);
  now = cutoff;
  expect((await access(assignedPerformanceId)).status).toBe(403);
  expect((await access(second!.id)).status).toBe(200);
  await db
    .update(performances)
    .set({ startsAt: now })
    .where(eq(performances.id, assignedPerformanceId));
  expect((await access(assignedPerformanceId)).status).toBe(200);
});
