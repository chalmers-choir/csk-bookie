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
import { createDoorCommands } from "~/features/door/commands";
import { createDoorLookup } from "~/features/door/lookup";
import { events } from "~/features/events/tables";
import { findPublishedEvent } from "~/features/events/service";
import { readTicketMailConfig } from "~/features/ticket-delivery/config";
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
import { createTestWalletSigner } from "../../support/wallet-pass";

const start = new Date("2027-02-12T12:00:00Z");
const mail = { from: "CSK Bookie <bookie@example.test>", supportEmail: "help@example.test" };
const quote = { unitPriceMinor: 12500, currency: "SEK" };

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let otherConnection: ReturnType<typeof database.connect>;
let app: ReturnType<typeof createApp>;
let organizerAuth: Record<string, string>;
let doorAuth: Record<string, string>;
let organizerId: string;
let now = start;
const clock = () => now;

beforeAll(async () => {
  database = await createTestDatabase();
  otherConnection = database.connect();
  const { db } = database;
  await db.insert(events).values({
    slug: "winter-concert",
    title: "Vinterkonsert",
    description: "Julsånger med Chalmers Sångkör.",
    venue: "Konserthuset",
    capacity: 200,
    startsAt: new Date("2027-12-04T18:00:00Z"),
    timeZone: "Europe/Stockholm",
    status: "published",
    firstPublishedAt: start,
    doorPriceMinor: quote.unitPriceMinor,
    currency: quote.currency,
  });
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
    getPublishedEvent: (slug) => findPublishedEvent(db, slug, clock),
    reserveBooking: createPublicBooking(db, clock),
    door: { commands: createDoorCommands(db, clock), lookup: createDoorLookup(db, clock) },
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
) {
  const response = await app.request("/api/events/winter-concert/bookings", {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": key },
    body: JSON.stringify({
      name: "Ada Lind",
      email: `ada-${randomUUID()}@example.com`,
      quantity,
      quote,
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

async function emailedScanCodes(email: TicketEmail) {
  const pdfs = await Promise.all(
    email.attachments
      .filter(({ contentType }) => contentType === "application/pdf")
      .map(({ content }) => readTicketPdf(content)),
  );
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
  expect(pdfs.map(({ text }) => text.slice(0, 2))).toEqual([
    ["Biljett 1 av 3", "Vinterkonsert"],
    ["Biljett 2 av 3", "Vinterkonsert"],
    ["Biljett 3 av 3", "Vinterkonsert"],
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
  expect(pdf.text[0]).toBe("Ticket 2 of 2");
  expect((await deliveryStatus(booking.id)).body.deliveryLocale).toBe("en");
});

test("a Booking replay reuses the original delivery and sends no extra email", async () => {
  await drain();
  const key = randomUUID();
  const first = await book(2, "sv", key);
  const replay = await app.request("/api/events/winter-concert/bookings", {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": key },
    body: JSON.stringify({
      name: first.booking.bookerName,
      email: first.booking.bookerEmail,
      quantity: 2,
      quote,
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

test("a multi-Ticket email and resend carry signed Wallet passes for the same admissions", async () => {
  await drain();
  const wallet = createTestWalletSigner();
  try {
    const env = {
      SMTP_URL: "smtp://127.0.0.1:1025",
      TICKET_MAIL_FROM: mail.from,
      TICKET_SUPPORT_EMAIL: mail.supportEmail,
      ...wallet.env,
    };
    expect(() => readTicketMailConfig({ ...env, TICKET_WALLET_TEAM_ID: "WRONG12345" })).toThrow(
      "Wallet pass type and team IDs must match the signing certificate",
    );
    const walletMail = readTicketMailConfig(env);
    const { booking, tickets: issued } = await book(2, "en");
    const other = await book(1, "sv");
    const { worker, outbox } = workerFor(database.db, { mail: walletMail! });
    expect(await worker.runDue()).toBe(2);
    const initial = outbox.find(({ to }) => to === booking.bookerEmail)!;
    const otherEmail = outbox.find(({ to }) => to === other.booking.bookerEmail)!;

    function walletPasses(email: TicketEmail) {
      const attachments = email.attachments.filter(({ filename }) => filename.endsWith(".pkpass"));
      expect(attachments.map(({ filename }) => filename)).toEqual([
        `ticket-1-of-2-${booking.reference}.pkpass`,
        `ticket-2-of-2-${booking.reference}.pkpass`,
      ]);
      return attachments.map(({ filename, content, contentType }) => {
        expect(contentType).toBe("application/vnd.apple.pkpass");
        return wallet.verify(filename, content);
      });
    }

    expect(otherEmail.text).toContain("lägga till den i Apple Wallet");
    const otherPass = otherEmail.attachments.find(
      ({ contentType }) => contentType === "application/vnd.apple.pkpass",
    )!;
    expect(wallet.verify(otherPass.filename, otherPass.content).barcodes[0]?.message).toBe(
      other.tickets[0]!.scanCode,
    );
    expect(initial.text).toContain("Apple Wallet");
    expect(initial.html).toContain("Apple Wallet");
    expect(await emailedScanCodes(initial)).toEqual(
      issued.map(({ scanCode }) => expectedQr(scanCode)),
    );
    const passes = walletPasses(initial);
    const eventPath = `/api/staff/events/${booking.eventId}`;
    const payment = await app.request(`${eventPath}/bookings/${booking.id}/door-payment`, {
      method: "PUT",
      headers: organizerAuth,
    });
    expect(payment.status).toBe(200);
    for (const [index, pass] of passes.entries()) {
      expect(pass).toMatchObject({
        passTypeIdentifier: "pass.example.test.bookie",
        teamIdentifier: "ABC1234567",
        eventTicket: {
          headerFields: [{ value: `Ticket ${index + 1} of 2` }],
          primaryFields: [{ value: "Vinterkonsert" }],
          secondaryFields: [{ value: "Konserthuset" }],
          auxiliaryFields: [{ value: "Saturday, 4 December 2027 at 19:00" }],
        },
        barcodes: [{ format: "PKBarcodeFormatQR", message: issued[index]!.scanCode }],
      });
      for (const result of ["CHECKED_IN", "ALREADY_CHECKED_IN"]) {
        const response = await app.request(`${eventPath}/check-ins`, {
          method: "POST",
          headers: {
            ...organizerAuth,
            "content-type": "application/json",
            "idempotency-key": randomUUID(),
          },
          body: JSON.stringify({ scanCode: pass.barcodes[0]!.message }),
        });
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ result, ticket: { number: index + 1 } });
      }
    }
    expect(new Set(passes.map(({ serialNumber }) => serialNumber)).size).toBe(2);
    expect((await resend(booking.id)).status).toBe(202);
    expect(await worker.runDue()).toBe(1);
    expect(outbox[2]!.to).toBe(booking.bookerEmail);
    expect(walletPasses(outbox[2]!)).toEqual(passes);
  } finally {
    wallet.close();
  }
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
