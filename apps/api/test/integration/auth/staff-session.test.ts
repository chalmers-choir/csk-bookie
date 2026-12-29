import { authSessions } from "@chalmers-choir/auth/db";
import { ordinaryLine } from "../../support/pricing-fixtures";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createApp } from "~/app";
import { createLocalSignIn, localStaffEnabled, seedLocalStaff } from "~/auth/local-staff";
import {
  credentialDigest,
  createStaffResolver,
  issueStaffSession,
  staffSessionCookie,
} from "~/auth/sessions";
import { authorizeStaff, type StaffRole } from "~/auth/staff";
import { staffActors, staffEventGrants } from "~/auth/tables";
import { createPublicBooking } from "~/features/bookings/public-service";
import { bookings, tickets } from "~/features/bookings/tables";
import { ticketCheckIns } from "~/features/door/tables";
import { insertEvent } from "../../support/fixtures";
import { createTestDatabase } from "../../support/test-db";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let app: ReturnType<typeof createApp>;
let assignedEventId: string;
let otherEventId: string;

beforeAll(async () => {
  database = await createTestDatabase();
  const { db } = database;
  const assigned = await insertEvent(db, {
    slug: "winter-concert",
    title: "Winter Concert",
    venue: "Concert Hall",
    status: "published",
  });
  const other = await insertEvent(db, {
    slug: "other-event",
    title: "Other Event",
    venue: "Concert Hall",
    status: "published",
  });
  assignedEventId = assigned.id;
  otherEventId = other.id;

  await seedLocalStaff(db);
  const resolveStaffActor = createStaffResolver(db);
  app = createApp({
    reserveBooking: createPublicBooking(db),
    resolveStaffActor,
    localSignIn: createLocalSignIn(db),
  });

  app.get("/test/organizer", async (c) => {
    const access = authorizeStaff(await resolveStaffActor(c.req.raw.headers), "organizer");
    if ("actor" in access) return c.json({ actorId: access.actor.id });
    return c.json({ code: access.code }, access.status);
  });
  app.get("/test/events/:eventId", async (c) => {
    const access = authorizeStaff(await resolveStaffActor(c.req.raw.headers), {
      performanceId: c.req.param("eventId"),
    });
    if ("actor" in access) return c.json({ actorId: access.actor.id });
    return c.json({ code: access.code }, access.status);
  });
}, 30_000);

afterAll(async () => {
  await database?.close();
});

function signIn(role: StaffRole, transport: "bearer" | "cookie", target = app) {
  return target.request("/api/staff/dev/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ role, transport }),
  });
}

async function bearerSession(role: StaffRole) {
  const response = await signIn(role, "bearer");
  expect(response.status).toBe(200);
  expect(response.headers.get("set-cookie")).toBeNull();
  expect(response.headers.get("cache-control")).toBe("no-store");
  const { token } = await response.json();
  expect(token).toMatch(/^[\w-]{43}$/);
  return { authorization: `Bearer ${token}` };
}

test("local sign-in requires explicit development mode and the local database", () => {
  const url = "postgres://csk_bookie:development-only@127.0.0.1:5545/csk_bookie";
  expect(
    localStaffEnabled({ NODE_ENV: "development", BOOKIE_LOCAL_STAFF_SIGN_IN: "true" }, url),
  ).toBe(true);
  expect(localStaffEnabled({ NODE_ENV: "development" }, url)).toBe(false);
  for (const NODE_ENV of [undefined, "test", "production"]) {
    expect(localStaffEnabled({ NODE_ENV, BOOKIE_LOCAL_STAFF_SIGN_IN: "true" }, url)).toBe(false);
  }
  expect(() =>
    localStaffEnabled(
      { NODE_ENV: "development", BOOKIE_LOCAL_STAFF_SIGN_IN: "true" },
      url.replace("127.0.0.1", "remote.example"),
    ),
  ).toThrow("local csk_bookie development database");
});

test("the default app has no local route and rejects even a valid fixture session", async () => {
  const defaultApp = createApp({
    reserveBooking: createPublicBooking(database.db),
  });
  const headers = await bearerSession("organizer");

  expect((await signIn("organizer", "bearer", defaultApp)).status).toBe(404);
  expect((await defaultApp.request("/api/staff/session", { headers })).status).toBe(401);
});

test("rejects missing and forged staff credentials with the trusted endpoint enabled", async () => {
  const requests: HeadersInit[] = [
    {},
    { "x-staff-role": "organizer", cookie: `${staffSessionCookie}=organizer` },
    { cookie: `${staffSessionCookie}=${"a".repeat(43)}` },
    { authorization: `Bearer ${"b".repeat(43)}` },
  ];
  for (const headers of requests) {
    const response = await app.request("/api/staff/session", { headers });
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ code: "STAFF_SESSION_REQUIRED" });
  }

  const response = await app.request("/test/organizer");
  expect(response.status).toBe(401);
  expect(await response.json()).toEqual({ code: "STAFF_SESSION_REQUIRED" });
});

test.each([
  ["text/plain", JSON.stringify({ role: "organizer", transport: "cookie" })],
  ["application/json", "{"],
  ["application/json", JSON.stringify({ role: "admin", transport: "cookie" })],
])("rejects an invalid sign-in request (%s, %s)", async (contentType, body) => {
  const response = await app.request("/api/staff/dev/sign-in", {
    method: "POST",
    headers: { "content-type": contentType },
    body,
  });

  expect(response.status).toBe(400);
  expect(response.headers.get("set-cookie")).toBeNull();
  expect(await response.json()).toEqual({ code: "INVALID_REQUEST" });
});

test("issues an HTTP-only Organizer session with access across Events", async () => {
  const response = await signIn("organizer", "cookie");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ role: "organizer" });
  const cookie = response.headers.get("set-cookie");
  expect(cookie).toContain("HttpOnly");
  expect(cookie).toContain("SameSite=Strict");
  const headers = { cookie: cookie?.split(";")[0] ?? "" };

  const session = await app.request("/api/staff/session", { headers });
  expect(session.status).toBe(200);
  const organizer = await app.request("/test/organizer", { headers });
  expect(organizer.status).toBe(200);
  const { actorId } = await organizer.json();
  expect(await session.json()).toEqual({ role: "organizer", staffId: actorId });
  expect((await app.request(`/test/events/${assignedEventId}`, { headers })).status).toBe(200);
  expect((await app.request(`/test/events/${otherEventId}`, { headers })).status).toBe(200);
});

test("a Door Staff session is restricted to its Event even with a forged Organizer header", async () => {
  const headers = { ...(await bearerSession("door")), "x-staff-role": "organizer" };

  const session = await app.request("/api/staff/session", { headers });
  expect(session.status).toBe(200);
  const assigned = await app.request(`/test/events/${assignedEventId}`, { headers });
  expect(assigned.status).toBe(200);
  const { actorId } = await assigned.json();
  expect(await session.json()).toEqual({ role: "door", staffId: actorId });
  for (const path of ["/test/organizer", `/test/events/${otherEventId}`]) {
    const response = await app.request(path, { headers });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ code: "STAFF_ACCESS_DENIED" });
  }

  const sessions = await database.db.select().from(authSessions);
  expect(sessions.length).toBeGreaterThan(0);
  expect(
    sessions.every(
      ({ issuer, subject, sid }) => issuer === null && subject === null && sid === null,
    ),
  ).toBe(true);
  expect(sessions.every(({ tokenDigest }) => /^[a-f0-9]{64}$/.test(tokenDigest))).toBe(true);
  expect(sessions.some(({ tokenDigest }) => headers.authorization.includes(tokenDigest))).toBe(
    false,
  );
});

test("rechecks expiry and grant revocation and preserves the actor used for attribution", async () => {
  const { db } = database;
  const firstHeaders = await bearerSession("door");
  const path = `/test/events/${assignedEventId}`;
  const { actorId } = await (await app.request(path, { headers: firstHeaders })).json();
  await seedLocalStaff(db);
  const secondHeaders = await bearerSession("door");
  expect(await (await app.request(path, { headers: secondHeaders })).json()).toEqual({ actorId });

  const [organizer] = await db.select().from(staffActors).where(eq(staffActors.role, "organizer"));
  const issuedAt = Date.now() - 2000;
  const expired = await issueStaffSession(
    db,
    { actorId: organizer!.id, expiresAt: new Date(issuedAt + 1000) },
    () => issuedAt,
  );
  expect(
    (await app.request("/test/organizer", { headers: { authorization: `Bearer ${expired}` } }))
      .status,
  ).toBe(401);
  const now = new Date();
  const [booking] = await db
    .insert(bookings)
    .values({
      performanceId: assignedEventId,
      reference: "AUTH-TEST",
      bookerName: "Test Contact",
      bookerEmail: "test@example.com",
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
      scanCode: "test-scan-code",
      number: 1,
      priceClassName: "Ordinary",
    })
    .returning();
  await db.insert(ticketCheckIns).values({
    performanceId: assignedEventId,
    bookingId: booking!.id,
    ticketId: ticket!.id,
    checkedInAt: now,
    checkedInByUserId: actorId,
  });

  await db
    .update(staffEventGrants)
    .set({ revokedAt: now })
    .where(eq(staffEventGrants.actorId, actorId));
  try {
    expect((await app.request(path, { headers: firstHeaders })).status).toBe(401);
    expect((await app.request("/api/staff/session", { headers: secondHeaders })).status).toBe(401);
    const [recordedBooking] = await db.select().from(bookings).where(eq(bookings.id, booking!.id));
    const [recordedCheckIn] = await db
      .select()
      .from(ticketCheckIns)
      .where(eq(ticketCheckIns.ticketId, ticket!.id));
    expect(recordedBooking?.paidByUserId).toBe(actorId);
    expect(recordedCheckIn?.checkedInByUserId).toBe(actorId);
  } finally {
    await db
      .update(staffEventGrants)
      .set({ revokedAt: null })
      .where(eq(staffEventGrants.actorId, actorId));
  }
});

test("a malformed session payload or a missing Actor/incorrect grant cannot authorize staff", async () => {
  const { db } = database;
  const [door] = await db.select().from(staffActors).where(eq(staffActors.role, "door"));
  const [organizer] = await db.select().from(staffActors).where(eq(staffActors.role, "organizer"));
  const [grant] = await db
    .select()
    .from(staffEventGrants)
    .where(eq(staffEventGrants.actorId, door!.id));
  const headers = await bearerSession("organizer");
  const digest = credentialDigest(headers.authorization.slice("Bearer ".length));
  for (const data of [
    { actorId: "not-a-uuid", grantId: null },
    { actorId: crypto.randomUUID(), grantId: null },
    { actorId: organizer!.id, grantId: grant!.id },
  ]) {
    await db.update(authSessions).set({ data }).where(eq(authSessions.tokenDigest, digest));
    expect((await app.request("/api/staff/session", { headers })).status).toBe(401);
  }
});
