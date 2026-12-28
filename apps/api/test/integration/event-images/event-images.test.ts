import { afterAll, beforeAll, expect, test } from "bun:test";
import { storage as objectStorage, type Storage } from "@chalmers-choir/storage";
import { storedFiles } from "@chalmers-choir/storage/files";
import { eq, inArray, sql } from "drizzle-orm";
import { createApp } from "~/app";
import { createLocalSignIn, seedLocalStaff } from "~/auth/local-staff";
import { createStaffResolver } from "~/auth/sessions";
import { createEventImages } from "~/features/event-images/service";
import { eventFiles, type EventFiles } from "~/features/event-images/storage";
import { events } from "~/features/events/tables";
import { publicEvent } from "~/features/events/contracts";
import {
  organizerEvent,
  organizerPerformance,
  type OrganizerEventInput,
} from "~/features/events/organizer-contracts";
import { createOrganizerEvents } from "~/features/events/organizer-service";
import { findPublicEvent, listPublicEvents } from "~/features/events/service";
import { createPublicBooking } from "~/features/bookings/public-service";
import { insertEvent } from "../../support/fixtures";
import { ordinaryPrice } from "../../support/pricing-fixtures";
import { createTestDatabase } from "../../support/test-db";
import { testImageStorage } from "../../support/image-storage";

const staffEvents = "/api/staff/events";
const now = new Date("2027-04-01T12:00:00Z");

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let app: ReturnType<typeof createApp>;
let organizerAuth: Record<string, string>;
let objects: Storage;
let files: EventFiles;
let failWrite = false;
let failDelete = false;
const useGarage = process.env.TEST_IMAGE_GARAGE === "1";

async function expectRetired(id: string, retentionDays = 90) {
  const [row] = await database.db
    .select({
      liveId: storedFiles.liveId,
      deleteAfter: storedFiles.deleteAfter,
      matchesRetention: sql<boolean>`abs(extract(epoch from (${storedFiles.deleteAfter} - (now() + ${retentionDays}::int * interval '1 day')))) < 60`,
    })
    .from(storedFiles)
    .where(eq(storedFiles.id, id));
  expect(row?.liveId).toBeNull();
  expect(row?.deleteAfter).toBeInstanceOf(Date);
  expect(row?.matchesRetention).toBe(true);
  // Origins already return 404. Bytes stay after retirement for paired recovery.
  expect(await objects.stat("files/" + id)).toBeDefined();
}
const storedKeys: string[] = [];
let slugCount = 0;

beforeAll(async () => {
  database = await createTestDatabase();
  const { db } = database;
  await insertEvent(db, { slug: "winter-concert", title: "Winter concert", venue: "Hall" });
  await seedLocalStaff(db);
  objects = testImageStorage();
  files = eventFiles(db, {
    ...objects,
    async write(key, bytes, type) {
      storedKeys.push(key.slice("files/".length));
      if (failWrite) throw Error("storage unavailable");
      await objects.write(key, bytes, type);
    },
    async delete(key) {
      if (failDelete) throw Error("storage unavailable");
      await objects.delete(key);
    },
  });
  const organizerEvents = createOrganizerEvents(db, { clock: () => now });
  app = createApp({
    events: {
      list: () => listPublicEvents(db, now),
      get: (slug, origin) => findPublicEvent(db, { slug }, { origin, now }),
    },
    reserveBooking: createPublicBooking(db, () => now),
    organizerEvents,
    eventImages: createEventImages(db, files),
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

function fixture(name: string) {
  return Bun.file(new URL(`../../fixtures/images/${name}`, import.meta.url)).bytes();
}

function send(method: string, path: string, body?: unknown) {
  return app.request(path, {
    method,
    headers:
      body === undefined ? organizerAuth : { ...organizerAuth, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** A new draft Event with one draft Performance. */
async function newShow(overrides: Partial<OrganizerEventInput> = {}) {
  const created = await send("POST", staffEvents, {
    slug: `image-concert-${++slugCount}`,
    title: "Vårkonsert",
    summary: "Körmusik i vår.",
    body: "En kväll med körmusik.",
    priceClasses: [ordinaryPrice()],
    currency: "SEK",
    venue: "Concert Hall",
    address: "Götaplatsen 8, Göteborg",
    ...overrides,
  });
  expect(created.status).toBe(201);
  const event = organizerEvent.parse(await created.json());
  const added = await send("POST", `${staffEvents}/${event.id}/performances`, {
    schedule: {
      timeZone: "Europe/Stockholm",
      startsAtLocal: "2027-04-02T19:00",
      bookingOpensAtLocal: null,
      bookingClosesAtLocal: null,
    },
    capacity: 10,
  });
  expect(added.status).toBe(201);
  return { event, performance: organizerPerformance.parse(await added.json()) };
}

async function upload(
  eventId: string,
  name: string,
  fields: Record<string, string> = {},
  bytes?: Uint8Array<ArrayBuffer>,
  kind: "image" | "poster" = "image",
) {
  const form = new FormData();
  form.set("file", new File([bytes ?? (await fixture(name))], name));
  for (const [field, value] of Object.entries(fields)) form.set(field, value);
  return app.request(`${staffEvents}/${eventId}/${kind}`, {
    method: "PUT",
    headers: organizerAuth,
    body: form,
  });
}

async function updatedEvent(response: Response) {
  expect(response.status).toBe(200);
  return organizerEvent.parse(await response.json());
}

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({ code });
}

test("an Organizer uploads an Event image and sees it before the Event is published", async () => {
  const { event } = await newShow();
  expect(event.image).toBeNull();

  const withImage = await updatedEvent(
    await upload(event.id, "photo.png", { alt: "The choir on stage", credit: "Anna Foto" }),
  );
  expect(withImage.image).toEqual({
    url: expect.stringMatching(new RegExp(`^/api/staff/events/${event.id}/image/[\\w-]+$`)),
    alt: "The choir on stage",
    credit: "Anna Foto",
    focalPoint: { x: 50, y: 50 },
    width: 30,
    height: 20,
  });

  const image = await app.request(withImage.image!.url, { headers: organizerAuth });
  expect(image.status).toBe(200);
  expect(image.headers.get("content-type")).toBe("image/png");
  expect(new Uint8Array(await image.arrayBuffer())).toEqual(await fixture("photo.png"));

  const preview = publicEvent.parse(
    await (await send("GET", `${staffEvents}/${event.id}/preview`)).json(),
  );
  expect(preview.image).toEqual(withImage.image);
  await expectError(await app.request(withImage.image!.url), 401, "STAFF_SESSION_REQUIRED");
});

test("guests reach the image at an immutable URL only while the Event is published", async () => {
  const { event, performance } = await newShow();
  const staffImage = (await updatedEvent(await upload(event.id, "photo.png", { alt: "Kören" })))
    .image!;
  const version = staffImage.url.split("/").at(-1)!;
  const publicUrl = `/api/events/${event.slug}/image/${version}`;
  await expectError(await app.request(publicUrl), 404, "EVENT_NOT_FOUND");

  expect((await send("POST", `/api/staff/performances/${performance.id}/publish`)).status).toBe(
    200,
  );
  const guestEvent = publicEvent.parse(
    await (await app.request(`/api/events/${event.slug}`)).json(),
  );
  expect(guestEvent.image).toEqual({ ...staffImage, url: `http://localhost${publicUrl}` });
  const image = await app.request(publicUrl);
  expect(image.status).toBe(200);
  expect(image.headers.get("content-type")).toBe("image/png");
  expect(image.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  expect(new Uint8Array(await image.arrayBuffer())).toEqual(await fixture("photo.png"));
  await expectError(
    await app.request(`/api/events/${event.slug}/image/not-the-version`),
    404,
    "EVENT_NOT_FOUND",
  );

  expect((await send("POST", `/api/staff/performances/${performance.id}/unpublish`)).status).toBe(
    200,
  );
  await expectError(await app.request(publicUrl), 404, "EVENT_NOT_FOUND");
});

test("the server strips EXIF and XMP from an upload that skipped the browser", async () => {
  const { event } = await newShow();
  const staffImage = (await updatedEvent(await upload(event.id, "photo-exif.jpg"))).image!;
  const served = await send("GET", staffImage.url);
  expect(served.status).toBe(200);
  const text = new TextDecoder("latin1").decode(await served.arrayBuffer());
  expect(text).toContain("JFIF");
  expect(text).not.toContain("SECRET");
});

test("publishing is refused while the Event image has no alt text", async () => {
  const { event, performance } = await newShow();
  await updatedEvent(await upload(event.id, "photo.png"));

  await expectError(
    await send("POST", `/api/staff/performances/${performance.id}/publish`),
    409,
    "EVENT_IMAGE_ALT_REQUIRED",
  );
  await expectError(
    await send("POST", `${staffEvents}/${event.id}/publish`, { performanceIds: [performance.id] }),
    409,
    "EVENT_IMAGE_ALT_REQUIRED",
  );

  await updatedEvent(await send("PATCH", `${staffEvents}/${event.id}/image`, { alt: "Kören" }));
  expect((await send("POST", `/api/staff/performances/${performance.id}/publish`)).status).toBe(
    200,
  );
  await expectError(
    await send("PATCH", `${staffEvents}/${event.id}/image`, { alt: " " }),
    409,
    "EVENT_IMAGE_ALT_REQUIRED",
  );
  await expectError(
    await upload(event.id, "photo.png", { alt: "" }),
    409,
    "EVENT_IMAGE_ALT_REQUIRED",
  );
});

test("an Organizer re-crops and re-credits the image without changing its URL", async () => {
  const { event } = await newShow();
  const uploaded = (await updatedEvent(await upload(event.id, "photo.png", { alt: "Kören" })))
    .image!;
  const writes = storedKeys.length;
  const recropped = await updatedEvent(
    await send("PATCH", `${staffEvents}/${event.id}/image`, {
      focalPoint: { x: 20, y: 75.5 },
      credit: "Per Foto",
    }),
  );
  expect(recropped.image).toEqual({
    ...uploaded,
    focalPoint: { x: 20, y: 75.5 },
    credit: "Per Foto",
  });
  await expectError(
    await send("PATCH", `${staffEvents}/${event.id}/image`, { focalPoint: { x: 101, y: 0 } }),
    400,
    "INVALID_REQUEST",
  );
  const uncredited = await updatedEvent(
    await send("PATCH", `${staffEvents}/${event.id}/image`, { credit: null }),
  );
  expect(uncredited.image?.credit).toBeNull();
  expect(storedKeys.length).toBe(writes);

  const { event: bare } = await newShow();
  await expectError(
    await send("PATCH", `${staffEvents}/${bare.id}/image`, { alt: "Kören" }),
    404,
    "EVENT_IMAGE_NOT_FOUND",
  );
});

test("replacing or removing the image gives it a new URL and retires the old file", async () => {
  const { event, performance } = await newShow();
  const first = (
    await updatedEvent(await upload(event.id, "photo.png", { alt: "Kören", credit: "Anna Foto" }))
  ).image!;
  const firstKey = storedKeys.at(-1)!;
  await updatedEvent(
    await send("PATCH", `${staffEvents}/${event.id}/image`, { focalPoint: { x: 10, y: 10 } }),
  );
  expect((await send("POST", `/api/staff/performances/${performance.id}/publish`)).status).toBe(
    200,
  );

  const replaced = (await updatedEvent(await upload(event.id, "photo-lossy.webp"))).image!;
  expect(replaced.url).not.toBe(first.url);
  expect(replaced).toMatchObject({
    alt: "Kören",
    credit: "Anna Foto",
    focalPoint: { x: 50, y: 50 },
  });
  await expectRetired(firstKey);
  const firstVersion = first.url.split("/").at(-1);
  await expectError(
    await app.request(`/api/events/${event.slug}/image/${firstVersion}`),
    404,
    "EVENT_NOT_FOUND",
  );
  const replacedVersion = replaced.url.split("/").at(-1);
  const served = await app.request(`/api/events/${event.slug}/image/${replacedVersion}`);
  expect(served.headers.get("content-type")).toBe("image/webp");

  const replacedKey = storedKeys.at(-1)!;
  const removed = await updatedEvent(await send("DELETE", `${staffEvents}/${event.id}/image`));
  expect(removed.image).toBeNull();
  await expectRetired(replacedKey);
  await expectError(
    await app.request(`/api/events/${event.slug}/image/${replacedVersion}`),
    404,
    "EVENT_NOT_FOUND",
  );
  const guestEvent = publicEvent.parse(
    await (await app.request(`/api/events/${event.slug}`)).json(),
  );
  expect(guestEvent.image).toBeNull();
});

test("refuses files that are not small JPEG, PNG or WebP images and keeps no copy", async () => {
  const { event } = await newShow();
  const before = storedKeys.length;
  await expectError(
    await upload(event.id, "image.svg", {}, new TextEncoder().encode("<svg/>")),
    400,
    "IMAGE_UNSUPPORTED",
  );
  await expectError(await upload(event.id, "too-wide.jpg"), 413, "IMAGE_TOO_LARGE");
  const oversized = new Uint8Array(1_700_000);
  oversized.set(await fixture("photo.png"));
  await expectError(await upload(event.id, "huge.png", {}, oversized), 413, "IMAGE_TOO_LARGE");
  expect(storedKeys.length).toBe(before);

  const unpublishedAltless = await newShow();
  const refused = await app.request(`${staffEvents}/${unpublishedAltless.event.id}/image`, {
    method: "PUT",
    headers: organizerAuth,
    body: new FormData(),
  });
  await expectError(refused, 400, "INVALID_REQUEST");
});

test("a refused attachment remains pending for cleanup", async () => {
  const { event, performance } = await newShow();
  await updatedEvent(await upload(event.id, "photo.png", { alt: "Kören" }));
  expect((await send("POST", `/api/staff/performances/${performance.id}/publish`)).status).toBe(
    200,
  );
  const keep = storedKeys.at(-1)!;
  await expectError(
    await upload(event.id, "photo.png", { alt: "" }),
    409,
    "EVENT_IMAGE_ALT_REQUIRED",
  );
  await expectRetired(storedKeys.at(-1)!, 1);
  expect(await files.read(keep)).toEqual(await fixture("photo.png"));
});

test("only Organizers can change or read an Event image through the staff routes", async () => {
  const { event } = await newShow();
  const imagePath = `${staffEvents}/${event.id}/image`;
  for (const method of ["PUT", "PATCH", "DELETE"]) {
    await expectError(await app.request(imagePath, { method }), 401, "STAFF_SESSION_REQUIRED");
  }
  await expectError(await app.request(`${imagePath}/some-version`), 401, "STAFF_SESSION_REQUIRED");
});

test("an Event has a poster beside its image, and each is replaced on its own", async () => {
  const { event, performance } = await newShow();
  const poster = (name: string) => upload(event.id, name, {}, undefined, "poster");
  await updatedEvent(await upload(event.id, "photo.png", { alt: "Kören" }));
  const { image } = await updatedEvent(await send("GET", `${staffEvents}/${event.id}`));
  const imageKey = storedKeys.at(-1)!;

  const first = (await updatedEvent(await poster("photo.png"))).poster!;
  const firstKey = storedKeys.at(-1)!;
  expect(first).toEqual({
    url: expect.stringMatching(new RegExp(`^/api/staff/events/${event.id}/poster/[\\w-]+$`)),
    width: 30,
    height: 20,
  });
  expect((await send("GET", first.url)).headers.get("content-type")).toBe("image/png");
  await expectError(await app.request(first.url), 401, "STAFF_SESSION_REQUIRED");

  const replaced = await updatedEvent(await poster("photo-lossy.webp"));
  expect(replaced.image).toEqual(image);
  await expectRetired(firstKey);
  const version = replaced.poster!.url.split("/").at(-1);
  const publicUrl = `/api/events/${event.slug}/poster/${version}`;
  await expectError(await app.request(publicUrl), 404, "EVENT_NOT_FOUND");
  expect((await send("POST", `/api/staff/performances/${performance.id}/publish`)).status).toBe(
    200,
  );
  expect((await app.request(publicUrl)).headers.get("content-type")).toBe("image/webp");
  const guestEvent = publicEvent.parse(
    await (await app.request(`/api/events/${event.slug}`)).json(),
  );
  expect(guestEvent.poster?.url).toBe(`http://localhost${publicUrl}`);

  const before = storedKeys.length;
  await expectError(await poster("too-wide.jpg"), 413, "IMAGE_TOO_LARGE");
  expect(storedKeys.length).toBe(before);

  const posterKey = storedKeys.at(-1)!;
  const removed = await updatedEvent(await send("DELETE", `${staffEvents}/${event.id}/poster`));
  expect(removed).toMatchObject({ poster: null, image });
  await expectRetired(posterKey);
  expect(await files.read(imageKey)).toEqual(await fixture("photo.png"));
});

test("a poster for a missing Event is refused and left for cleanup", async () => {
  const missing = await upload(crypto.randomUUID(), "photo.png", {}, undefined, "poster");
  await expectError(missing, 404, "EVENT_NOT_FOUND");
  await expectRetired(storedKeys.at(-1)!, 1);
});

test("racing replacements preserve the winning version and only retire superseded images", async () => {
  const { event, performance } = await newShow();
  await updatedEvent(await upload(event.id, "photo.png", { alt: "Kören" }));
  expect((await send("POST", `/api/staff/performances/${performance.id}/publish`)).status).toBe(
    200,
  );
  const before = storedKeys.length;
  const responses = await Promise.all([
    upload(event.id, "photo.png"),
    upload(event.id, "photo-lossy.webp"),
  ]);
  for (const response of responses) expect(response.status).toBe(200);
  const current = publicEvent.parse(await (await app.request(`/api/events/${event.slug}`)).json());
  const version = current.image!.url.split("/").at(-1);
  expect((await app.request(`/api/events/${event.slug}/image/${version}`)).status).toBe(200);
  expect(new Set(storedKeys.slice(before)).size).toBe(2);
  const rows = await database.db
    .select()
    .from(storedFiles)
    .where(inArray(storedFiles.id, storedKeys.slice(before)));
  expect(rows.filter((row) => row.liveId !== null)).toHaveLength(1);
  expect(rows.filter((row) => row.deleteAfter !== null)).toHaveLength(1);
});

test("a failed storage write leaves the current image and reference intact", async () => {
  const { event } = await newShow();
  const original = (await updatedEvent(await upload(event.id, "photo.png"))).image!;
  const currentId = storedKeys.at(-1)!;
  failWrite = true;
  try {
    expect((await upload(event.id, "photo-lossy.webp")).status).toBe(500);
  } finally {
    failWrite = false;
  }
  const [row] = await database.db.select().from(events).where(eq(events.id, event.id));
  expect(row?.imageFileId).toBe(currentId);
  expect((await send("GET", original.url)).status).toBe(200);
  const [failed] = await database.db
    .select()
    .from(storedFiles)
    .where(eq(storedFiles.id, storedKeys.at(-1)!));
  expect(failed?.liveId).toBeNull();
  expect(failed?.deleteAfter).toBeInstanceOf(Date);
});

test("a referenced file cannot retire; cleanup retries a retired file without touching the current image", async () => {
  const { event } = await newShow();
  await updatedEvent(await upload(event.id, "photo.png"));
  const retiredId = storedKeys.at(-1)!;
  await updatedEvent(await upload(event.id, "photo-lossy.webp"));
  const activeId = storedKeys.at(-1)!;
  await expect(database.db.transaction((tx) => files.retire(tx, activeId))).rejects.toThrow();
  await database.db
    .update(storedFiles)
    .set({ deleteAfter: sql`now() - interval '1 second'` })
    .where(eq(storedFiles.id, retiredId));
  failDelete = true;
  try {
    expect(await files.cleanup()).toEqual({ deleted: 0, failed: 1 });
  } finally {
    failDelete = false;
  }
  expect(await files.cleanup()).toEqual({ deleted: 0, failed: 0 });
  await database.db
    .update(storedFiles)
    .set({ retryAfter: sql`now() - interval '1 second'` })
    .where(eq(storedFiles.id, retiredId));
  expect(await files.cleanup()).toEqual({ deleted: 1, failed: 0 });
  expect(await database.db.select().from(storedFiles).where(eq(storedFiles.id, retiredId))).toEqual(
    [],
  );
  await expect(objects.stat("files/" + retiredId)).rejects.toMatchObject({ kind: "missing" });
  expect(await files.read(activeId)).toBeDefined();
});

test.skipIf(!useGarage)("Bookie's Garage key cannot use another bucket", async () => {
  const foreign = process.env.OTHER_S3_BUCKET;
  if (!foreign || foreign === process.env.S3_BUCKET) throw Error("Requires isolated second bucket");
  const other = objectStorage({ ...process.env, S3_BUCKET: foreign });
  await expect(other.ready()).rejects.toMatchObject({ kind: "forbidden" });
  await expect(
    other.write("files/" + crypto.randomUUID(), new Uint8Array([1]), "image/png"),
  ).rejects.toMatchObject({ kind: "forbidden" });
});
