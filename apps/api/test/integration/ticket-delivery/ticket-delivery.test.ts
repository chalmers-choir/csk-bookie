import { insertEventWithPerformance } from "~/features/events/performance";
import { ordinaryPrice, ordinaryQuote } from "../../support/pricing-fixtures";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq, isNotNull } from "drizzle-orm";
import { createApp } from "~/app";
import { createLocalSignIn, seedLocalStaff } from "~/auth/local-staff";
import { createStaffResolver } from "~/auth/sessions";
import type { StaffRole } from "~/auth/staff";
import { staffActors } from "~/auth/tables";
import type { Database } from "~/db/client";
import { createPublicBooking } from "~/features/bookings/public-service";
import { bookings, tickets } from "~/features/bookings/tables";
import { performances } from "~/features/events/tables";
import type { TicketEmail } from "~/features/ticket-delivery/email";
import { TicketDeliveryError } from "~/features/ticket-delivery/mail-transport";
import { ticketDeliverySummary } from "~/features/ticket-delivery/staff-contracts";
import { createTicketDeliveries } from "~/features/ticket-delivery/staff-service";
import { ticketDeliveries } from "~/features/ticket-delivery/tables";
import {
  createTicketDeliveryWorker,
  type TicketDeliveryWorkerOptions,
} from "~/features/ticket-delivery/worker";
import { createTestDatabase } from "../../support/test-db";
import { expectedQr, readTicketPdf } from "../../support/ticket-pdf";

const start = new Date("2027-02-12T12:00:00Z");
const mail = { from: "CSK Bookie <bookie@example.test>", supportEmail: "help@example.test" };

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let otherConnection: ReturnType<typeof database.connect>;
let app: ReturnType<typeof createApp>;
let organizerAuth: Record<string, string>;
let doorAuth: Record<string, string>;
let organizerId: string;
let performanceId: string;
let now = start;
const clock = () => now;

beforeAll(async () => {
  database = await createTestDatabase();
  otherConnection = database.connect();
  const { db } = database;
  performanceId = (
    await insertEventWithPerformance(db, {
      slug: "winter-concert",
      title: "Vinterkonsert",
      summary: "Julsånger med Chalmers Sångkör.",
      body: "Kören sjunger julsånger.",
      venue: "Konserthuset",
      address: "Götaplatsen 8, Göteborg",
      capacity: 200,
      startsAt: new Date("2027-12-04T18:00:00Z"),
      timeZone: "Europe/Stockholm",
      status: "published",
      firstPublishedAt: start,
      priceClasses: [ordinaryPrice()],
      allowReservations: true,
      currency: "SEK",
    })
  ).id;
  await seedLocalStaff(db);
  const [organizer] = await db
    .select({ id: staffActors.id })
    .from(staffActors)
    .where(eq(staffActors.role, "organizer"));
  if (!organizer) throw new Error("Missing seeded Organizer");
  organizerId = organizer.id;
  app = appFor(db);
  organizerAuth = await signIn("organizer");
  doorAuth = await signIn("door");
}, 30_000);

afterAll(async () => {
  try {
    await otherConnection?.close();
  } finally {
    await database?.close();
  }
});

function appFor(db: Database) {
  return createApp({
    reserveBooking: createPublicBooking(db, clock),
    ticketDeliveries: createTicketDeliveries(db),
    resolveStaffActor: createStaffResolver(db),
    localSignIn: createLocalSignIn(db),
  });
}

async function signIn(role: StaffRole) {
  const response = await app.request("/api/staff/dev/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ role, transport: "bearer" }),
  });
  expect(response.status).toBe(200);
  const { token } = await response.json();
  return { authorization: `Bearer ${token}` };
}

/** A worker whose mail service records accepted messages and fails on demand. */
function workerFor(
  db: Database = database.db,
  options: Partial<TicketDeliveryWorkerOptions> & { fail?: () => Error | undefined } = {},
) {
  const outbox: TicketEmail[] = [];
  const worker = createTicketDeliveryWorker(db, {
    mail,
    clock,
    async send(email) {
      const failure = options.fail?.();
      if (failure) throw failure;
      outbox.push(email);
    },
    ...options,
  });
  return { worker, outbox };
}

async function book(
  quantity: number,
  deliveryLocale: "sv" | "en" = "sv",
  key: string = randomUUID(),
  performance = performanceId,
) {
  const response = await app.request(`/api/performances/${performance}/bookings`, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": key },
    body: JSON.stringify({
      name: "Ada Lind",
      email: `ada-${randomUUID()}@example.com`,
      payment: "door",
      quote: ordinaryQuote(quantity),
      deliveryLocale,
    }),
  });
  expect([200, 201]).toContain(response.status);
  const { bookingReference } = await response.json();
  const [booking] = await database.db
    .select()
    .from(bookings)
    .where(eq(bookings.reference, bookingReference));
  if (!booking) throw new Error("Missing Booking");
  const issued = await database.db
    .select({ number: tickets.number, scanCode: tickets.scanCode })
    .from(tickets)
    .where(eq(tickets.bookingId, booking.id))
    .orderBy(tickets.number);
  return { status: response.status, booking, tickets: issued };
}

async function deliveryStatus(bookingId: string, headers = organizerAuth) {
  const response = await app.request(`/api/staff/bookings/${bookingId}/ticket-delivery`, {
    headers,
  });
  return { status: response.status, body: await response.json() };
}

async function resend(bookingId: string, headers = organizerAuth, target = app) {
  const response = await target.request(`/api/staff/bookings/${bookingId}/ticket-delivery/resend`, {
    method: "POST",
    headers,
  });
  return { status: response.status, body: await response.json() };
}

async function correct(bookingId: string, email: string, headers = organizerAuth, target = app) {
  const response = await target.request(
    `/api/staff/bookings/${bookingId}/ticket-delivery/recipient`,
    {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ email, reason: "mistyped" }),
    },
  );
  return { status: response.status, body: await response.json() };
}

/** The Booking's current codes in Ticket order. */
async function savedScanCodes(bookingId: string) {
  const rows = await database.db
    .select({ scanCode: tickets.scanCode })
    .from(tickets)
    .where(eq(tickets.bookingId, bookingId))
    .orderBy(tickets.number);
  return rows.map(({ scanCode }) => scanCode);
}

async function emailedScanCodes(email: TicketEmail) {
  const pdfs = await Promise.all(email.attachments.map(({ content }) => readTicketPdf(content)));
  return pdfs.map(({ qr }) => qr);
}

function claimedCount() {
  return database.db.$count(ticketDeliveries, isNotNull(ticketDeliveries.claimToken));
}

/** Deliver queued work from earlier tests so each test sees only its own deliveries. */
async function drain() {
  now = new Date(now.getTime() + 60 * 60_000);
  await workerFor().worker.runDue();
}

test("emails each Swedish Ticket as its own PDF and records acceptance", async () => {
  await drain();
  const { booking, tickets: issued } = await book(3, "sv");
  const { worker, outbox } = workerFor();

  expect(await worker.runDue()).toBe(1);

  expect(outbox).toHaveLength(1);
  const [email] = outbox;
  expect(email).toMatchObject({
    to: booking.bookerEmail,
    replyTo: mail.supportEmail,
    subject: "Dina biljetter till Vinterkonsert",
  });
  expect(email!.text).toContain(`Bokningsreferens: ${booking.reference}`);
  expect(email!.text).toContain("Julsånger med Chalmers Sångkör.");
  expect(email!.attachments.map(({ filename }) => filename)).toEqual([
    `biljett-1-av-3-${booking.reference}.pdf`,
    `biljett-2-av-3-${booking.reference}.pdf`,
    `biljett-3-av-3-${booking.reference}.pdf`,
  ]);
  const pdfs = await Promise.all(email!.attachments.map(({ content }) => readTicketPdf(content)));
  expect(email!.text).toContain("Plats: Konserthuset, Götaplatsen 8, Göteborg");
  expect(pdfs.map(({ text }) => text[3])).toEqual(
    Array(3).fill("Plats: Konserthuset, Götaplatsen 8, Göteborg"),
  );
  expect(pdfs.map(({ text }) => text.slice(0, 2))).toEqual([
    ["Biljett 1 av 3 · Ordinary", "Vinterkonsert"],
    ["Biljett 2 av 3 · Ordinary", "Vinterkonsert"],
    ["Biljett 3 av 3 · Ordinary", "Vinterkonsert"],
  ]);
  expect(pdfs.map(({ qr }) => qr)).toEqual(issued.map(({ scanCode }) => expectedQr(scanCode)));

  const { status, body } = await deliveryStatus(booking.id);
  expect(status).toBe(200);
  const summary = ticketDeliverySummary.parse(body);
  expect(summary).toMatchObject({
    bookingReference: booking.reference,
    recipientEmail: booking.bookerEmail,
    deliveryLocale: "sv",
    status: "accepted",
  });
  expect(summary.deliveries).toEqual([
    {
      id: expect.any(String),
      kind: "initial",
      status: "accepted",
      requestedAt: expect.any(String),
      requestedByStaffId: null,
      attempts: 1,
      lastAttemptAt: now.toISOString(),
      nextAttemptAt: null,
      acceptedAt: now.toISOString(),
      errorCategory: null,
    },
  ]);
});

test("a Performance's own Location replaces the Event's on the email and every Ticket", async () => {
  await drain();
  const [eventRow] = await database.db
    .select({ eventId: performances.eventId })
    .from(performances)
    .where(eq(performances.id, performanceId));
  const [away] = await database.db
    .insert(performances)
    .values({
      eventId: eventRow!.eventId,
      venue: "Vasaaulan",
      address: "Hörsalsvägen 1, Göteborg",
      capacity: 50,
      startsAt: new Date("2027-12-05T18:00:00Z"),
      timeZone: "Europe/Stockholm",
      status: "published",
      firstPublishedAt: start,
    })
    .returning();
  await book(2, "sv", randomUUID(), away!.id);
  const { worker, outbox } = workerFor();

  expect(await worker.runDue()).toBe(1);

  const [email] = outbox;
  expect(email!.text).toContain("Plats: Vasaaulan, Hörsalsvägen 1, Göteborg");
  expect(email!.text).not.toContain("Konserthuset");
  const pdfs = await Promise.all(email!.attachments.map(({ content }) => readTicketPdf(content)));
  expect(pdfs.map(({ text }) => text[3])).toEqual(
    Array(2).fill("Plats: Vasaaulan, Hörsalsvägen 1, Göteborg"),
  );
});

test("a worker on database time sends a delivery committed moments earlier", async () => {
  await drain();
  const { booking } = await book(1);
  const { worker, outbox } = workerFor(database.db, { clock: undefined });

  expect(await worker.runDue()).toBe(1);

  expect(outbox.map(({ to }) => to)).toEqual([booking.bookerEmail]);
});

test("emails English Tickets in the saved delivery language", async () => {
  await drain();
  const { booking } = await book(2, "en");
  const { worker, outbox } = workerFor();

  await worker.runDue();

  expect(outbox.map(({ subject }) => subject)).toEqual(["Your tickets for Vinterkonsert"]);
  const pdf = await readTicketPdf(outbox[0]!.attachments[1]!.content);
  expect(pdf.text[0]).toBe("Ticket 2 of 2 · Ordinary");
  expect((await deliveryStatus(booking.id)).body.deliveryLocale).toBe("en");
});

test("a Booking replay reuses the original delivery and sends no extra email", async () => {
  await drain();
  const key = randomUUID();
  const first = await book(2, "sv", key);
  const replay = await app.request(`/api/performances/${performanceId}/bookings`, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": key },
    body: JSON.stringify({
      name: first.booking.bookerName,
      email: first.booking.bookerEmail,
      payment: "door",
      quote: ordinaryQuote(2),
      deliveryLocale: "sv",
    }),
  });
  expect(replay.status).toBe(200);

  const { worker, outbox } = workerFor();
  expect(await worker.runDue()).toBe(1);
  expect(await worker.runDue()).toBe(0);

  expect(outbox).toHaveLength(1);
  const rows = await database.db
    .select()
    .from(ticketDeliveries)
    .where(eq(ticketDeliveries.bookingId, first.booking.id));
  expect(rows.map(({ kind }) => kind)).toEqual(["initial"]);
});

test("a send failure after commit leaves the Booking confirmed and needs attention", async () => {
  await drain();
  const { booking, tickets: issued } = await book(2);
  const { worker, outbox } = workerFor(database.db, {
    fail: () => new TicketDeliveryError("recipient_rejected", false),
  });

  await worker.runDue();

  expect(outbox).toHaveLength(0);
  const summary = ticketDeliverySummary.parse((await deliveryStatus(booking.id)).body);
  expect(summary.status).toBe("needs_attention");
  expect(summary.deliveries[0]).toMatchObject({ attempts: 1, errorCategory: "recipient_rejected" });
  const [stored] = await database.db.select().from(bookings).where(eq(bookings.id, booking.id));
  expect(stored?.reference).toBe(booking.reference);
  expect(await database.db.$count(tickets, eq(tickets.bookingId, booking.id))).toBe(issued.length);
});

test("retries transient failures with backoff and stops at the attempt budget", async () => {
  await drain();
  const recovered = await book(1);
  let failures = 1;
  const flaky = workerFor(database.db, {
    fail: () =>
      failures-- > 0 ? Object.assign(new Error("down"), { code: "ECONNECTION" }) : undefined,
  });

  await flaky.worker.runDue();
  let summary = ticketDeliverySummary.parse((await deliveryStatus(recovered.booking.id)).body);
  expect(summary.status).toBe("queued");
  expect(summary.deliveries[0]).toMatchObject({
    attempts: 1,
    errorCategory: "connection",
    nextAttemptAt: new Date(now.getTime() + 30_000).toISOString(),
  });

  expect(await flaky.worker.runDue()).toBe(0);
  now = new Date(now.getTime() + 30_000);
  expect(await flaky.worker.runDue()).toBe(1);
  summary = ticketDeliverySummary.parse((await deliveryStatus(recovered.booking.id)).body);
  expect(summary.deliveries[0]).toMatchObject({
    status: "accepted",
    attempts: 2,
    errorCategory: null,
  });
  expect(flaky.outbox).toHaveLength(1);

  const exhausted = await book(1);
  const down = workerFor(database.db, {
    maxAttempts: 2,
    fail: () => Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }),
  });
  await down.worker.runDue();
  now = new Date(now.getTime() + 30_000);
  await down.worker.runDue();
  summary = ticketDeliverySummary.parse((await deliveryStatus(exhausted.booking.id)).body);
  expect(summary.deliveries[0]).toMatchObject({
    status: "needs_attention",
    attempts: 2,
    errorCategory: "timeout",
    nextAttemptAt: null,
  });
});

test("recovers a claim interrupted by a worker restart", async () => {
  await drain();
  const { booking } = await book(2);
  const crashed = workerFor();
  const claim = await crashed.worker.claimNext();
  expect(claim?.bookingId).toBe(booking.id);

  const restarted = workerFor(otherConnection.db);
  expect(await restarted.worker.runDue()).toBe(0);
  now = new Date(now.getTime() + 2 * 60_000);
  expect(await restarted.worker.runDue()).toBe(1);

  expect(restarted.outbox.map(({ to }) => to)).toEqual([booking.bookerEmail]);
  const summary = ticketDeliverySummary.parse((await deliveryStatus(booking.id)).body);
  expect(summary.deliveries[0]).toMatchObject({ status: "accepted", attempts: 2 });

  // The stale worker can still finish sending, but it cannot overwrite the recovered outcome.
  await crashed.worker.deliver(claim!);
  const after = ticketDeliverySummary.parse((await deliveryStatus(booking.id)).body);
  expect(after.deliveries).toEqual(summary.deliveries);
});

test("an interrupted claim beyond the attempt budget needs attention without sending", async () => {
  await drain();
  const { booking } = await book(1);
  await workerFor(database.db, { maxAttempts: 1 }).worker.claimNext();
  now = new Date(now.getTime() + 2 * 60_000);
  const { worker, outbox } = workerFor(database.db, { maxAttempts: 1 });

  await worker.runDue();

  expect(outbox).toHaveLength(0);
  const summary = ticketDeliverySummary.parse((await deliveryStatus(booking.id)).body);
  expect(summary.deliveries[0]).toMatchObject({
    status: "needs_attention",
    attempts: 2,
    errorCategory: "interrupted",
  });
});

test("concurrent workers send each delivery once", async () => {
  await drain();
  const booked = await Promise.all([book(1), book(1), book(1), book(1)]);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const outbox: TicketEmail[] = [];
  const holdUntilReleased = (db: Database) =>
    createTicketDeliveryWorker(db, {
      mail,
      clock,
      async send(email) {
        await gate;
        outbox.push(email);
      },
    });

  const runs = Promise.all([
    holdUntilReleased(database.db).runDue(),
    holdUntilReleased(otherConnection.db).runDue(),
  ]);
  const deadline = performance.now() + 5_000;
  while ((await claimedCount()) < 2) {
    if (performance.now() > deadline) throw new Error("Both workers did not claim a delivery");
    await Bun.sleep(10);
  }
  release();
  const counts = await runs;

  expect(counts[0] + counts[1]).toBe(4);
  expect(Math.min(...counts)).toBeGreaterThan(0);
  expect(outbox.map(({ to }) => to).sort()).toEqual(
    booked.map(({ booking }) => booking.bookerEmail).sort(),
  );
});

test("an Organizer resend queues the same Tickets and language once", async () => {
  await drain();
  const { booking, tickets: issued } = await book(2, "en");
  const initial = workerFor();
  await initial.worker.runDue();

  const first = await resend(booking.id);
  const repeated = await resend(booking.id);

  expect(first.status).toBe(202);
  expect(repeated.status).toBe(200);
  const summary = ticketDeliverySummary.parse(repeated.body);
  expect(summary.status).toBe("queued");
  expect(summary.deliveries.map(({ kind, status }) => [kind, status])).toEqual([
    ["resend", "queued"],
    ["initial", "accepted"],
  ]);
  expect(summary.deliveries[0]?.requestedByStaffId).toBe(organizerId);

  const resent = workerFor();
  expect(await resent.worker.runDue()).toBe(1);
  expect(resent.outbox).toHaveLength(1);
  expect(resent.outbox[0]).toMatchObject({
    to: booking.bookerEmail,
    subject: "Your tickets for Vinterkonsert",
  });
  const codes = issued.map(({ scanCode }) => expectedQr(scanCode));
  expect(await emailedScanCodes(resent.outbox[0]!)).toEqual(codes);
  expect(await emailedScanCodes(initial.outbox[0]!)).toEqual(codes);
  expect((await deliveryStatus(booking.id)).body.status).toBe("accepted");

  expect((await resend(booking.id)).status).toBe(202);
});

test("a resend while the initial delivery is queued adds nothing", async () => {
  await drain();
  const { booking } = await book(1);

  const result = await resend(booking.id);

  expect(result.status).toBe(200);
  expect(ticketDeliverySummary.parse(result.body).deliveries.map(({ kind }) => kind)).toEqual([
    "initial",
  ]);
});

test("simultaneous resend requests queue one resend", async () => {
  await drain();
  const { booking } = await book(1);
  await workerFor().worker.runDue();
  const otherApp = appFor(otherConnection.db);

  const results = await Promise.all([
    resend(booking.id),
    resend(booking.id, organizerAuth, otherApp),
  ]);

  expect(results.map(({ status }) => status).sort()).toEqual([200, 202]);
  const rows = await database.db
    .select()
    .from(ticketDeliveries)
    .where(eq(ticketDeliveries.bookingId, booking.id));
  expect(rows.filter(({ kind }) => kind === "resend")).toHaveLength(1);
});

test("only an Organizer can read delivery status or resend", async () => {
  await drain();
  const { booking } = await book(1);
  await workerFor().worker.runDue();

  expect(await deliveryStatus(booking.id, doorAuth)).toEqual({
    status: 403,
    body: { code: "STAFF_ACCESS_DENIED" },
  });
  expect(await resend(booking.id, doorAuth)).toEqual({
    status: 403,
    body: { code: "STAFF_ACCESS_DENIED" },
  });
  expect(await deliveryStatus(booking.id, {})).toEqual({
    status: 401,
    body: { code: "STAFF_SESSION_REQUIRED" },
  });
  expect(await resend(booking.id, {})).toEqual({
    status: 401,
    body: { code: "STAFF_SESSION_REQUIRED" },
  });
  const rows = await database.db
    .select()
    .from(ticketDeliveries)
    .where(eq(ticketDeliveries.bookingId, booking.id));
  expect(rows).toHaveLength(1);

  expect(await resend(randomUUID())).toEqual({ status: 404, body: { code: "BOOKING_NOT_FOUND" } });
  expect((await deliveryStatus("not-a-uuid")).status).toBe(400);
});

test("correcting the address after an accepted delivery sends new codes to the new address only", async () => {
  await drain();
  const { booking, tickets: issued } = await book(2);
  await workerFor().worker.runDue();

  const corrected = await correct(booking.id, "right@example.com");

  expect(corrected.status).toBe(202);
  expect(ticketDeliverySummary.parse(corrected.body)).toMatchObject({
    recipientEmail: "right@example.com",
    status: "queued",
  });
  const codes = await savedScanCodes(booking.id);
  expect(new Set([...codes, ...issued.map(({ scanCode }) => scanCode)]).size).toBe(4);
  const { worker, outbox } = workerFor();
  expect(await worker.runDue()).toBe(1);
  expect(outbox.map(({ to }) => to)).toEqual(["right@example.com"]);
  expect(await emailedScanCodes(outbox[0]!)).toEqual(codes.map(expectedQr));
});

test("submitting the saved address again keeps the codes", async () => {
  await drain();
  const { booking, tickets: issued } = await book(1);
  await workerFor().worker.runDue();

  expect((await correct(booking.id, booking.bookerEmail)).status).toBe(202);

  expect(await savedScanCodes(booking.id)).toEqual(issued.map(({ scanCode }) => scanCode));
});

test("a correction keeps the code of a void Ticket", async () => {
  await drain();
  const { booking, tickets: issued } = await book(2);
  await database.db
    .update(tickets)
    .set({ voidedAt: now, voidReason: "cancelled" })
    .where(eq(tickets.scanCode, issued[0]!.scanCode));

  await correct(booking.id, "right@example.com");

  const codes = await savedScanCodes(booking.id);
  expect(codes[0]).toBe(issued[0]!.scanCode);
  expect(codes[1]).not.toBe(issued[1]!.scanCode);
});

test("a correction while an email is being sent still delivers to the new address", async () => {
  await drain();
  const { booking, tickets: issued } = await book(1);
  const sent: TicketEmail[] = [];
  const { worker } = workerFor(database.db, {
    async send(email) {
      sent.push(email);
      if (sent.length === 1) {
        expect((await correct(booking.id, "right@example.com")).status).toBe(202);
      }
    },
  });

  expect(await worker.runDue()).toBe(2);

  expect(sent.map(({ to }) => to)).toEqual([booking.bookerEmail, "right@example.com"]);
  expect(await emailedScanCodes(sent[0]!)).toEqual([expectedQr(issued[0]!.scanCode)]);
  const codes = await savedScanCodes(booking.id);
  expect(codes).not.toEqual(issued.map(({ scanCode }) => scanCode));
  expect(await emailedScanCodes(sent[1]!)).toEqual(codes.map(expectedQr));
  expect((await deliveryStatus(booking.id)).body.status).toBe("accepted");
});

test("a correction replaces a waiting retry with a prompt delivery to the new address", async () => {
  await drain();
  const { booking } = await book(1);
  await workerFor(database.db, {
    fail: () => new TicketDeliveryError("connection", true),
  }).worker.runDue();

  const corrected = await correct(booking.id, "right@example.com");

  expect(corrected.body.deliveries).toMatchObject([
    { kind: "initial", status: "queued", attempts: 0, errorCategory: null },
  ]);
  now = new Date(Math.max(now.getTime(), Date.now()));
  const { worker, outbox } = workerFor();
  await worker.runDue();
  expect(outbox.map(({ to }) => to)).toEqual(["right@example.com"]);
});

test("simultaneous corrections leave one address, one delivery and matching codes", async () => {
  await drain();
  const { booking } = await book(1);
  await workerFor().worker.runDue();
  const otherApp = appFor(otherConnection.db);

  const results = await Promise.all([
    correct(booking.id, "first@example.com"),
    correct(booking.id, "second@example.com", organizerAuth, otherApp),
  ]);

  expect(results.map(({ status }) => status)).toEqual([202, 202]);
  const { recipientEmail, deliveries } = (await deliveryStatus(booking.id)).body;
  expect(deliveries).toHaveLength(2);
  const { worker, outbox } = workerFor();
  await worker.runDue();
  expect(outbox.map(({ to }) => to)).toEqual([recipientEmail]);
  expect(await emailedScanCodes(outbox[0]!)).toEqual(
    (await savedScanCodes(booking.id)).map(expectedQr),
  );
});

test("only an Organizer can correct the address", async () => {
  await drain();
  const { booking, tickets: issued } = await book(1);

  expect((await correct(booking.id, "right@example.com", doorAuth)).status).toBe(403);
  expect((await correct(booking.id, "right@example.com", {})).status).toBe(401);

  expect((await deliveryStatus(booking.id)).body.recipientEmail).toBe(booking.bookerEmail);
  expect(await savedScanCodes(booking.id)).toEqual(issued.map(({ scanCode }) => scanCode));
});
