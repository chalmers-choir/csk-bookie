import { afterAll, beforeAll, expect, test } from "bun:test";
import { createApp } from "~/app";
import { createLocalSignIn, seedLocalStaff } from "~/auth/local-staff";
import { createStaffResolver } from "~/auth/sessions";
import type { StaffRole } from "~/auth/staff";
import { createPublicBooking } from "~/features/bookings/public-service";
import { createVenues } from "~/features/venues/service";
import { insertEvent } from "../../support/fixtures";
import { createTestDatabase } from "../../support/test-db";

const path = "/api/staff/venues";
const church = { name: "Örgryte kyrka", address: "Kyrkvägen 1, Göteborg", directions: null };
const hall = { name: "Aulan", address: "Skolgatan 2, Göteborg", directions: "Up the stairs." };

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let app: ReturnType<typeof createApp>;
let organizerAuth: Record<string, string>;

beforeAll(async () => {
  database = await createTestDatabase();
  const { db } = database;
  await insertEvent(db, { slug: "winter-concert", title: "Winter concert", venue: "Hall" });
  await seedLocalStaff(db);
  app = createApp({
    reserveBooking: createPublicBooking(db),
    venues: createVenues(db),
    resolveStaffActor: createStaffResolver(db),
    localSignIn: createLocalSignIn(db),
  });
  organizerAuth = await signIn("organizer");
}, 30_000);

afterAll(() => database?.close());

async function signIn(role: StaffRole) {
  const response = await app.request("/api/staff/dev/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ role, transport: "bearer" }),
  });
  return { authorization: `Bearer ${(await response.json()).token}` };
}

function send(method: string, url: string, body?: unknown, auth = organizerAuth) {
  return app.request(url, {
    method,
    headers: body === undefined ? auth : { ...auth, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test("Organizers add, change and delete Venues, listed in Swedish order", async () => {
  const added = await send("POST", path, church);
  expect(added.status).toBe(201);
  const { id } = await added.json();
  expect((await send("POST", path, hall)).status).toBe(201);
  expect(await (await send("GET", path)).json()).toMatchObject([hall, church]);

  const changed = await send("PUT", `${path}/${id}`, { ...church, directions: " By tram. " });
  expect(changed.status).toBe(200);
  expect(await changed.json()).toEqual({ id, ...church, directions: "By tram." });

  expect((await send("DELETE", `${path}/${id}`)).status).toBe(204);
  expect(await (await send("GET", path)).json()).toMatchObject([hall]);
  for (const gone of [
    await send("DELETE", `${path}/${id}`),
    await send("PUT", `${path}/${id}`, church),
  ]) {
    expect(gone.status).toBe(404);
    expect(await gone.json()).toEqual({ code: "VENUE_NOT_FOUND" });
  }
});

test("a Venue needs a name of its own and an address", async () => {
  const theatre = { name: "Teatern", address: "Torget 1, Göteborg", directions: null };
  const { id } = await (await send("POST", path, theatre)).json();
  const other = await (await send("POST", path, { ...theatre, name: "Biografen" })).json();
  for (const taken of [
    await send("POST", path, { ...theatre, name: "TEATERN" }),
    await send("PUT", `${path}/${other.id}`, theatre),
  ]) {
    expect(taken.status).toBe(409);
    expect(await taken.json()).toEqual({ code: "VENUE_NAME_IN_USE" });
  }
  expect((await send("PUT", `${path}/${id}`, { ...theatre, name: "teatern" })).status).toBe(200);
  expect((await send("POST", path, { ...theatre, name: " " })).status).toBe(400);
  expect((await send("POST", path, { name: "Kyrkan", directions: null })).status).toBe(400);
});

test("only Organizers reach the Venues", async () => {
  expect((await app.request(path)).status).toBe(401);
  const door = await signIn("door");
  expect((await send("GET", path, undefined, door)).status).toBe(403);
  expect((await send("POST", path, hall, door)).status).toBe(403);
});
