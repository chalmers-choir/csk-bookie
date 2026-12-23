import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createApp } from "~/app";
import type { StaffActor } from "~/auth/staff";
import { staffActors } from "~/auth/tables";
import { auditEvents } from "~/features/audit/tables";
import {
  createRetention,
  readRetentionPolicy,
  removedEmail,
  removedName,
} from "~/features/bookings/retention";
import { createPublicBooking, issueBooking } from "~/features/bookings/public-service";
import { bookings, tickets } from "~/features/bookings/tables";
import { discountUsage } from "~/features/discounts/redemption";
import { discountCodes, discountPriceClasses } from "~/features/discounts/tables";
import { createAdmissionList } from "~/features/door/admission-list";
import { createDoorCommands } from "~/features/door/commands";
import { createDoorLookup } from "~/features/door/lookup";
import { doorCommandReceipts, ticketCheckIns } from "~/features/door/tables";
import { performanceReservedTicketCount } from "~/features/events/reservations";
import { performances } from "~/features/events/tables";
import { createBookingFinance } from "~/features/payments/booking-finance";
import type { CheckoutPayment, CheckoutProvider, ProviderRefund } from "~/features/payments/mollie";
import { createPaymentAdmin } from "~/features/payments/payment-admin";
import { createOnlineCheckout } from "~/features/payments/online-checkout";
import { createPaymentReconciliation } from "~/features/payments/reconciliation";
import { onlineCheckouts, refunds } from "~/features/payments/tables";
import { createTicketDeliveries } from "~/features/ticket-delivery/staff-service";
import { ticketDeliveries } from "~/features/ticket-delivery/tables";
import { insertEvent } from "../../support/fixtures";
import { ordinaryClassId, ordinaryLine, ordinaryQuote } from "../../support/pricing-fixtures";
import { createTestDatabase } from "../../support/test-db";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let organizer: string;
let door: string;

/** An in-memory Mollie: payments, refunds and chargebacks that tests change directly. */
function fakeMollie() {
  const payments = new Map<string, CheckoutPayment>();
  const refundsById = new Map<string, ProviderRefund & { paymentId: string }>();
  const calls = { refund: 0 };
  let failNextRefund: "network" | "rejected" | undefined;
  const provider: CheckoutProvider = {
    async create({ checkoutId, amount }) {
      const id = `tr_${checkoutId.replaceAll("-", "")}`;
      const payment = { id, mode: "live", status: "open", amount, metadata: checkoutId };
      payments.set(id, payment);
      return { ...payment, checkoutUrl: "https://example.test/pay" };
    },
    async get(id) {
      const payment = payments.get(id);
      if (!payment) throw new Error("Unknown payment");
      const refunded = [...refundsById.values()]
        .filter((r) => r.paymentId === id && r.status !== "failed" && r.status !== "canceled")
        .reduce((sum, r) => sum + Number(r.amount.value), 0);
      return { ...payment, amountRefunded: { currency: "SEK", value: refunded.toFixed(2) } };
    },
    async refund({ paymentId, refundId, amount }) {
      calls.refund++;
      const mode = failNextRefund;
      failNextRefund = undefined;
      const refund = {
        id: `re_${calls.refund}${refundId.slice(0, 4)}`,
        status: "pending",
        amount,
        metadata: refundId,
        paymentId,
      };
      if (mode === "rejected") throw Object.assign(new Error("Rejected"), { statusCode: 422 });
      refundsById.set(refund.id, refund);
      // A lost response: Mollie made the refund but Bookie never heard.
      if (mode === "network") throw new Error("Connection reset");
      return refund;
    },
    async listRefunds(paymentId) {
      return [...refundsById.values()].filter((r) => r.paymentId === paymentId);
    },
  };
  return {
    provider,
    payments,
    refundsById,
    calls,
    failNextRefund(mode: "network" | "rejected") {
      failNextRefund = mode;
    },
    externalRefund(paymentId: string, value: string) {
      const id = `re_ext${refundsById.size}`;
      refundsById.set(id, {
        id,
        status: "refunded",
        amount: { currency: "SEK", value },
        paymentId,
      });
    },
  };
}

beforeAll(async () => {
  database = await createTestDatabase();
  const actors = await database.db
    .insert(staffActors)
    .values([
      { providerIssuer: "test", providerSubject: "finance-organizer", role: "organizer" },
      { providerIssuer: "test", providerSubject: "finance-door", role: "door" },
    ])
    .returning();
  organizer = actors[0]!.id;
  door = actors[1]!.id;
}, 30_000);
afterAll(async () => await database?.close());

async function setup(slug: string, capacity = 4) {
  const { db } = database;
  const event = await insertEvent(db, {
    slug,
    title: "Finance concert",
    venue: "Hall",
    status: "published",
    startsAt: new Date(Date.now() + 7 * 86_400_000),
    capacity,
    allowOnline: true,
  });
  if (!event) throw new Error("Missing Event");
  const mollie = fakeMollie();
  const finance = createBookingFinance(db, { provider: mollie.provider });
  const checkout = createOnlineCheckout(db, {
    returnOrigin: "http://127.0.0.1:5173",
    webhookOrigin: "https://example.test",
    provider: mollie.provider,
    onPaymentChanged: finance.syncPayment,
  });
  const commands = createDoorCommands(db);
  const app = createApp({
    reserveBooking: createPublicBooking(db),
    onlineCheckout: checkout,
    bookingFinance: finance,
    ticketDeliveries: createTicketDeliveries(db),
    door: { lookup: createDoorLookup(db), commands, admissionList: createAdmissionList(db) },
    async resolveStaffActor(headers): Promise<StaffActor | null> {
      const role = headers.get("fixture-role");
      if (role === "organizer") return { id: organizer, role };
      if (role === "door") return { id: door, role, performanceIds: [event.id] };
      return null;
    },
  });
  const staff = (
    path: string,
    method = "GET",
    body?: unknown,
    role = "organizer",
    key = randomUUID(),
  ) =>
    app.request(path, {
      method,
      headers: {
        "fixture-role": role,
        "idempotency-key": key,
        ...(body !== undefined && { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  async function paidOnlineBooking(quantity = 2) {
    const start = await app.request(`/api/performances/${event!.id}/checkout`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
      body: JSON.stringify({
        name: "Ada Lind",
        email: `ada-${randomUUID()}@example.com`,
        payment: "online",
        quote: ordinaryQuote(quantity),
        deliveryLocale: "en",
      }),
    });
    expect(start.status).toBe(200);
    const { checkoutId } = await start.json();
    const paymentId = `tr_${checkoutId.replaceAll("-", "")}`;
    mollie.payments.get(paymentId)!.status = "paid";
    await webhook(checkoutId, paymentId);
    const [row] = await db
      .select({ bookingId: onlineCheckouts.bookingId })
      .from(onlineCheckouts)
      .where(eq(onlineCheckouts.id, checkoutId));
    return { bookingId: row!.bookingId!, checkoutId, paymentId };
  }
  function webhook(checkoutId: string, paymentId: string) {
    return app.request(`/api/mollie/webhook/${checkoutId}`, {
      method: "POST",
      body: new URLSearchParams({ id: paymentId }),
    });
  }
  async function doorBooking(quantity = 3) {
    const response = await app.request(`/api/performances/${event!.id}/bookings`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
      body: JSON.stringify({
        name: "Bo Berg",
        email: "bo@example.com",
        payment: "door",
        quote: ordinaryQuote(quantity),
      }),
    });
    expect(response.status).toBe(201);
    const { bookingReference } = await response.json();
    const [booking] = await db
      .select()
      .from(bookings)
      .where(eq(bookings.reference, bookingReference));
    return booking!;
  }
  async function reserved() {
    const [row] = await db
      .select({ count: performanceReservedTicketCount })
      .from(performances)
      .where(eq(performances.id, event!.id));
    return row!.count;
  }
  return {
    event,
    app,
    mollie,
    finance,
    checkout,
    commands,
    staff,
    paidOnlineBooking,
    doorBooking,
    reserved,
    webhook,
  };
}

test("cancelling unpaid Tickets voids them, returns their seats and lowers what is due at the door", async () => {
  const { event, staff, doorBooking, reserved, commands } = await setup("finance-door");
  const booking = await doorBooking(3);
  expect(await reserved()).toBe(3);

  const cancelled = await staff(`/api/staff/bookings/${booking.id}/cancellations`, "POST", {
    ticketNumbers: [2],
    refund: "none",
  });
  expect(cancelled.status).toBe(200);
  const summary = await cancelled.json();
  expect(summary.tickets.map((t: { voidReason: string | null }) => t.voidReason)).toEqual([
    null,
    "cancelled",
    null,
  ]);
  expect(summary.cancelledAt).toBeNull();
  expect(await reserved()).toBe(2);

  const view = await staff(`/api/staff/performances/${event.id}/bookings/${booking.id}`);
  const detail = await view.json();
  expect(detail.payment.amountDueMinor).toBe(2 * 12500);
  expect(detail.ticketCount).toBe(2);
  expect(detail.tickets[1].voidedAt).toBeString();

  const [voided] = await database.db
    .select()
    .from(tickets)
    .where(eq(tickets.bookingId, booking.id))
    .orderBy(tickets.number)
    .offset(1);
  await commands.recordPayment(event.id, booking.id, door);
  const scan = await commands.checkIn(
    { performanceId: event.id, actorId: door, idempotencyKey: randomUUID() },
    { scanCode: voided!.scanCode },
  );
  expect(scan.status).toBe(409);
  expect(scan.body).toMatchObject({ code: "TICKET_VOIDED", ticket: { number: 2 } });

  // A paid-at-door Ticket can be refunded by hand; an admitted Ticket cannot be cancelled.
  const [first] = await database.db
    .select()
    .from(tickets)
    .where(eq(tickets.bookingId, booking.id))
    .orderBy(tickets.number);
  await commands.checkIn(
    { performanceId: event.id, actorId: door, idempotencyKey: randomUUID() },
    { ticketId: first!.id },
  );
  const admitted = await staff(`/api/staff/bookings/${booking.id}/cancellations`, "POST", {
    ticketNumbers: [1],
    refund: "manual",
  });
  expect(await admitted.json()).toEqual({ code: "TICKET_ADMITTED" });
  const manual = await staff(`/api/staff/bookings/${booking.id}/cancellations`, "POST", {
    ticketNumbers: [3],
    refund: "manual",
  });
  const after = await manual.json();
  expect(after.refunds).toMatchObject([
    { method: "manual", amountMinor: 12500, status: "refunded" },
  ]);
  expect(after.paymentState).toBe("partially_refunded");
  // The admitted guest keeps their seat.
  expect(await reserved()).toBe(1);
  expect(after.history.map((h: { kind: string }) => h.kind)).toEqual(
    expect.arrayContaining(["booking_cancelled", "refund_requested"]),
  );
});

test("an online cancellation refunds through Mollie once, even when retried", async () => {
  const { staff, paidOnlineBooking, mollie } = await setup("finance-online");
  const { bookingId } = await paidOnlineBooking(2);
  const key = randomUUID();
  const body = { ticketNumbers: [1], refund: "mollie" };

  const first = await staff(
    `/api/staff/bookings/${bookingId}/cancellations`,
    "POST",
    body,
    "organizer",
    key,
  );
  expect(first.status).toBe(200);
  const retry = await staff(
    `/api/staff/bookings/${bookingId}/cancellations`,
    "POST",
    body,
    "organizer",
    key,
  );
  expect(retry.status).toBe(200);
  const conflicting = await staff(
    `/api/staff/bookings/${bookingId}/cancellations`,
    "POST",
    { refund: "mollie" },
    "organizer",
    key,
  );
  expect(await conflicting.json()).toEqual({ code: "IDEMPOTENCY_CONFLICT" });
  expect(mollie.calls.refund).toBe(1);

  const summary = await retry.json();
  expect(summary.refunds).toMatchObject([
    { method: "mollie", amountMinor: 12500, status: "pending" },
  ]);
  expect(summary.refundableMinor).toBe(12500);
  const again = await staff(`/api/staff/bookings/${bookingId}/cancellations`, "POST", {
    ticketNumbers: [1],
    refund: "mollie",
  });
  expect(await again.json()).toEqual({ code: "TICKET_ALREADY_VOID" });

  const doorStaff = await staff(
    `/api/staff/bookings/${bookingId}/cancellations`,
    "POST",
    body,
    "door",
  );
  expect(doorStaff.status).toBe(403);
  const anonymous = await staff(`/api/staff/bookings/${bookingId}`, "GET", undefined, "none");
  expect(anonymous.status).toBe(401);
});

test("a lost refund response is adopted rather than refunded twice, and rejections open a review", async () => {
  const { staff, paidOnlineBooking, mollie, finance, checkout } = await setup("finance-recovery");
  const { bookingId } = await paidOnlineBooking(2);

  mollie.failNextRefund("network");
  const cancelled = await staff(`/api/staff/bookings/${bookingId}/cancellations`, "POST", {
    ticketNumbers: [2],
    refund: "mollie",
  });
  expect((await cancelled.json()).refunds).toMatchObject([{ status: "requested" }]);
  await database.db.update(refunds).set({ updatedAt: new Date(Date.now() - 120_000) });
  await createPaymentReconciliation(database.db, { checkout, finance }).run();
  expect(mollie.calls.refund).toBe(1);
  expect((await finance.summary(bookingId))!.refunds).toMatchObject([{ status: "pending" }]);

  mollie.failNextRefund("rejected");
  const rejected = await staff(`/api/staff/bookings/${bookingId}/cancellations`, "POST", {
    ticketNumbers: [1],
    refund: "mollie",
  });
  const summary = await rejected.json();
  expect(summary.refunds[1]).toMatchObject({ status: "failed" });
  expect(summary.review).toMatchObject({ reason: "refund_failed" });
  // The Organizer meant to cancel, so the Ticket stays void while they sort out the money.
  expect(summary.cancelledAt).toBeString();

  const resolved = await staff(`/api/staff/bookings/${bookingId}/review/resolve`, "POST", {
    note: "Paid back by Swish",
  });
  expect((await resolved.json()).review).toBeNull();
});

test("refunds and chargebacks made in Mollie reach Bookie through the webhook", async () => {
  const { paidOnlineBooking, mollie, webhook, finance, reserved } = await setup(
    "finance-external",
    6,
  );

  // A full refund in the dashboard voids every unused Ticket and needs nobody.
  const full = await paidOnlineBooking(2);
  mollie.externalRefund(full.paymentId, "250.00");
  expect((await webhook(full.checkoutId, full.paymentId)).status).toBe(200);
  let summary = (await finance.summary(full.bookingId))!;
  expect(summary.tickets.map((t) => t.voidReason)).toEqual(["refunded", "refunded"]);
  expect(summary.paymentState).toBe("refunded");
  expect(summary.review).toBeNull();
  expect(await reserved()).toBe(0);
  // A repeated webhook changes nothing.
  await webhook(full.checkoutId, full.paymentId);
  expect((await finance.summary(full.bookingId))!.refunds).toHaveLength(1);

  // A partial refund names no Tickets, so an Organizer decides.
  const partial = await paidOnlineBooking(2);
  mollie.externalRefund(partial.paymentId, "50.00");
  await webhook(partial.checkoutId, partial.paymentId);
  summary = (await finance.summary(partial.bookingId))!;
  expect(summary.tickets.every((t) => !t.voidedAt)).toBe(true);
  expect(summary.review).toMatchObject({ reason: "external_refund" });

  // A chargeback voids unused Tickets and always needs an Organizer.
  const disputed = await paidOnlineBooking(1);
  mollie.payments.get(disputed.paymentId)!.amountChargedBack = { currency: "SEK", value: "125.00" };
  await webhook(disputed.checkoutId, disputed.paymentId);
  summary = (await finance.summary(disputed.bookingId))!;
  expect(summary.tickets[0]!.voidReason).toBe("charged_back");
  expect(summary.paymentState).toBe("charged_back");
  expect(summary.review).toMatchObject({ reason: "chargeback" });
});

test("reconciliation confirms a paid checkout whose webhook never came", async () => {
  const { event, app, mollie, finance, checkout } = await setup("finance-missed");
  const start = await app.request(`/api/performances/${event.id}/checkout`, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
    body: JSON.stringify({
      name: "Cy",
      email: "cy@example.com",
      payment: "online",
      quote: ordinaryQuote(1),
    }),
  });
  const { checkoutId } = await start.json();
  mollie.payments.get(`tr_${checkoutId.replaceAll("-", "")}`)!.status = "paid";
  await database.db
    .update(onlineCheckouts)
    .set({ createdAt: new Date(Date.now() - 10 * 60_000) })
    .where(eq(onlineCheckouts.id, checkoutId));

  const outcome = await createPaymentReconciliation(database.db, { checkout, finance }).run();
  expect(outcome.checkouts).toBe(1);
  const [row] = await database.db
    .select()
    .from(onlineCheckouts)
    .where(eq(onlineCheckouts.id, checkoutId));
  expect(row!.status).toBe("confirmed");
});

test("cancelling a discounted Ticket gives its place back to the code's quota", async () => {
  const { db } = database;
  const { event, staff } = await setup("finance-discount");
  const [priceClass] = await db
    .insert(discountPriceClasses)
    .values({ eventId: event.eventId, name: "Student", priceMinor: 5000 })
    .returning();
  const [code] = await db
    .insert(discountCodes)
    .values({
      eventId: event.eventId,
      priceClassId: priceClass!.id,
      code: "STUDENT",
      ticketLimit: 5,
    })
    .returning();
  const booking = await db.transaction((tx) =>
    issueBooking(tx, {
      performanceId: event.id,
      bookerName: "Di",
      bookerEmail: "di@example.com",
      lines: [
        ordinaryLine(1),
        { classId: priceClass!.id, name: "Student", quantity: 2, unitPriceMinor: 5000 },
      ],
      discountCodeId: code!.id,
      discountedQuantity: 2,
      currency: "SEK",
    }),
  );
  expect((await discountUsage(db, code!.id)).confirmed).toBe(2);
  await staff(`/api/staff/bookings/${booking.id}/cancellations`, "POST", {
    ticketNumbers: [1, 3],
    refund: "none",
  });
  expect((await discountUsage(db, code!.id)).confirmed).toBe(1);
  expect(ordinaryClassId).toBeString();
});

test("organizers export a minimal admission list and correct a mistyped address, both audited", async () => {
  const { event, staff, doorBooking } = await setup("finance-door-list");
  const booking = await doorBooking(2);
  await staff(`/api/staff/bookings/${booking.id}/cancellations`, "POST", {
    ticketNumbers: [2],
    refund: "none",
  });

  expect(
    (await staff(`/api/staff/performances/${event.id}/admission-list`, "GET", undefined, "door"))
      .status,
  ).toBe(403);
  const list = await staff(`/api/staff/performances/${event.id}/admission-list`);
  expect(list.headers.get("content-type")).toContain("text/csv");
  const csv = await list.text();
  const rows = csv.split("\r\n");
  expect(rows).toHaveLength(3);
  expect(rows[2]).toContain(booking.reference);
  expect(csv).not.toContain("bo@example.com");

  const corrected = await staff(
    `/api/staff/bookings/${booking.id}/ticket-delivery/recipient`,
    "POST",
    { email: "bo.berg@example.com", reason: "mistyped" },
  );
  expect(corrected.status).toBe(202);
  const [saved] = await database.db.select().from(bookings).where(eq(bookings.id, booking.id));
  expect(saved!.bookerEmail).toBe("bo.berg@example.com");
  const deliveries = await database.db
    .select()
    .from(ticketDeliveries)
    .where(eq(ticketDeliveries.bookingId, booking.id));
  expect(deliveries.length).toBeGreaterThanOrEqual(1);
  const kinds = (await database.db.select().from(auditEvents)).map((e) => e.kind);
  expect(kinds).toEqual(
    expect.arrayContaining(["admission_list_exported", "booking_email_corrected"]),
  );
  expect(JSON.stringify(await database.db.select().from(auditEvents))).not.toContain("example.com");
  const { history } = await (await staff(`/api/staff/bookings/${booking.id}`)).json();
  expect(history).toContainEqual(
    expect.objectContaining({
      kind: "booking_email_corrected",
      details: { reason: "mistyped" },
    }),
  );
});

test("retention removes contact details 30 days after the Performance but keeps the money records", async () => {
  const { db } = database;
  const { event, doorBooking, paidOnlineBooking } = await setup("finance-retention");
  const booking = await doorBooking(1);
  const paid = await paidOnlineBooking(1);
  const reviewed = await doorBooking(1);
  await db
    .update(bookings)
    .set({ reviewReason: "amount_mismatch", reviewOpenedAt: new Date() })
    .where(eq(bookings.id, reviewed.id));
  const retention = createRetention(db, readRetentionPolicy({}));
  const startedDaysAgo = (days: number) =>
    db
      .update(performances)
      .set({ startsAt: new Date(Date.now() - days * 86_400_000) })
      .where(eq(performances.id, event.id));
  const readBooking = async (id: string) =>
    (await db.select().from(bookings).where(eq(bookings.id, id)))[0]!;
  const readCheckout = async () =>
    (await db.select().from(onlineCheckouts).where(eq(onlineCheckouts.id, paid.checkoutId)))[0]!;

  await startedDaysAgo(29);
  await retention.run();
  expect((await readBooking(booking.id)).bookerEmail).toBe(booking.bookerEmail);
  expect((await readCheckout()).bookerName).toBe("Ada Lind");

  await startedDaysAgo(31);
  await retention.run();
  const removed = { bookerName: removedName, bookerEmail: removedEmail };
  expect(await readBooking(booking.id)).toMatchObject({
    ...removed,
    reference: booking.reference,
    lines: booking.lines,
  });
  expect(await readBooking(paid.bookingId)).toMatchObject(removed);
  expect(await readCheckout()).toMatchObject({
    ...removed,
    status: "confirmed",
    molliePaymentId: paid.paymentId,
  });
  expect((await readBooking(reviewed.id)).bookerEmail).toBe(reviewed.bookerEmail);

  expect(await retention.run()).toMatchObject({ bookings: 0, checkouts: 0 });
});

test("retention removes scan codes and check-in history but keeps which Tickets were used", async () => {
  const { db } = database;
  const { event, doorBooking, commands, reserved } = await setup("finance-retention-door", 10);
  const booking = await doorBooking(2);
  const reviewed = await doorBooking(1);
  await db
    .update(bookings)
    .set({ reviewReason: "amount_mismatch", reviewOpenedAt: new Date() })
    .where(eq(bookings.id, reviewed.id));
  const ticketsOf = (id: string) =>
    db.select().from(tickets).where(eq(tickets.bookingId, id)).orderBy(tickets.number);
  const checkInsOf = (id: string) =>
    db.select().from(ticketCheckIns).where(eq(ticketCheckIns.bookingId, id));
  const admit = async (bookingId: string, ticketId: string) => {
    await commands.recordPayment(event.id, bookingId, door);
    const result = await commands.checkIn(
      { performanceId: event.id, actorId: door, idempotencyKey: randomUUID() },
      { ticketId },
    );
    if (result.status !== 200 || !("checkIn" in result.body)) throw new Error("Not admitted");
    return result.body.checkIn.id;
  };
  const [first, second] = await ticketsOf(booking.id);
  const [reviewedTicket] = await ticketsOf(reviewed.id);
  await admit(booking.id, first!.id);
  const undone = await admit(booking.id, second!.id);
  await commands.undo(
    { performanceId: event.id, actorId: door, idempotencyKey: randomUUID() },
    undone,
  );
  await admit(reviewed.id, reviewedTicket!.id);
  const reviewedCheckIns = await checkInsOf(reviewed.id);
  const receipts = () =>
    db.select().from(doorCommandReceipts).where(eq(doorCommandReceipts.performanceId, event.id));
  const retention = createRetention(db, readRetentionPolicy({}));
  const startDaysAgo = async (days: number) => {
    const startsAt = new Date(Date.now() - days * 86_400_000);
    await db.update(performances).set({ startsAt }).where(eq(performances.id, event.id));
    return startsAt;
  };

  await startDaysAgo(29);
  await retention.run();
  expect(await ticketsOf(booking.id)).toEqual([first!, second!]);
  expect(await checkInsOf(booking.id)).toHaveLength(2);
  expect(await receipts()).toHaveLength(4);

  const startsAt = await startDaysAgo(31);
  const outcome = await retention.run();

  expect(outcome).toMatchObject({ bookings: 1, scanCodes: 2, checkIns: 2, doorReceipts: 4 });
  expect(await receipts()).toEqual([]);
  const codes = (await ticketsOf(booking.id)).map(({ scanCode }) => scanCode);
  expect(codes).toEqual([`removed-${first!.id}`, `removed-${second!.id}`]);
  expect(await checkInsOf(booking.id)).toMatchObject([
    { ticketId: first!.id, checkedInAt: startsAt, undoneAt: null },
  ]);
  const [saved] = await db.select().from(bookings).where(eq(bookings.id, booking.id));
  expect(saved).toMatchObject({ idempotencyKey: null, requestFingerprint: null });
  expect(await reserved()).toBe(3);
  // An open review keeps everything until an Organizer resolves it.
  expect(await ticketsOf(reviewed.id)).toEqual([reviewedTicket!]);
  expect(await checkInsOf(reviewed.id)).toEqual(reviewedCheckIns);

  expect(Object.values(await retention.run()).every((count) => count === 0)).toBe(true);
  const removals = await db
    .select()
    .from(auditEvents)
    .where(eq(auditEvents.kind, "guest_data_removed"));
  expect(JSON.stringify(removals)).not.toContain(first!.scanCode);
});

test("a paid checkout without a Booking keeps its contact until an Organizer resolves it", async () => {
  const { db } = database;
  const { event, app, mollie, checkout, webhook } = await setup("finance-checkout-review");
  const admin = createPaymentAdmin(db, checkout);
  const adminApp = createApp({
    reserveBooking: createPublicBooking(db),
    paymentAdmin: admin,
    async resolveStaffActor(headers): Promise<StaffActor | null> {
      const role = headers.get("fixture-role");
      if (role === "organizer") return { id: organizer, role };
      return role === "door" ? { id: door, role, performanceIds: [event.id] } : null;
    },
  });
  const start = await app.request(`/api/performances/${event.id}/checkout`, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
    body: JSON.stringify({
      name: "Cy Dahl",
      email: "cy@example.com",
      payment: "online",
      quote: ordinaryQuote(1),
    }),
  });
  const { checkoutId } = await start.json();
  const paymentId = `tr_${checkoutId.replaceAll("-", "")}`;
  const resolve = (role = "organizer") =>
    adminApp.request(`/api/staff/payments/live/${checkoutId}/resolve`, {
      method: "POST",
      headers: { "fixture-role": role, "content-type": "application/json" },
      body: JSON.stringify({ note: "Refunded in Mollie" }),
    });
  const read = async () =>
    (await db.select().from(onlineCheckouts).where(eq(onlineCheckouts.id, checkoutId)))[0]!;
  expect((await resolve()).status).toBe(409);

  Object.assign(mollie.payments.get(paymentId)!, {
    status: "paid",
    amount: { currency: "SEK", value: "1.00" },
  });
  await webhook(checkoutId, paymentId);
  await db
    .update(onlineCheckouts)
    .set({ expiresAt: new Date(Date.now() - 31 * 86_400_000) })
    .where(eq(onlineCheckouts.id, checkoutId));
  const retention = createRetention(db, readRetentionPolicy({}));
  await retention.run();
  expect(await read()).toMatchObject({ status: "needs_review", bookerEmail: "cy@example.com" });
  expect((await admin.list(0, true)).payments).toContainEqual(
    expect.objectContaining({
      id: checkoutId,
      contact: { name: "Cy Dahl", email: "cy@example.com" },
    }),
  );

  expect((await resolve("door")).status).toBe(403);
  expect((await resolve()).status).toBe(200);
  expect((await resolve()).status).toBe(409);
  const review = await admin.list(0, true);
  expect(review.payments.map(({ id }) => id)).not.toContain(checkoutId);
  expect(review.exceptions.checkoutsNeedingReview).toBe(0);
  const all = await admin.list(0, false);
  const resolved = all.payments.find(({ id }) => id === checkoutId);
  expect(resolved?.status).toBe("resolved");
  expect(resolved).not.toHaveProperty("contact");

  await retention.run();
  expect(await read()).toMatchObject({
    bookerName: removedName,
    bookerEmail: removedEmail,
    requestFingerprint: "",
    checkoutUrl: null,
    molliePaymentId: paymentId,
  });
});

test("public booking routes are rate limited per client, and one address cannot hoard seat holds", async () => {
  const { event, mollie } = await setup("finance-limits", 20);
  const db = database.db;
  const app = createApp({
    reserveBooking: createPublicBooking(db),
    onlineCheckout: createOnlineCheckout(db, {
      returnOrigin: "http://127.0.0.1:5173",
      webhookOrigin: "https://example.test",
      provider: mollie.provider,
    }),
    publicLimits: { bookings: 4, discountGuesses: 2, windowMs: 60_000 },
  });
  const hold = () =>
    app.request(`/api/performances/${event.id}/checkout`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": randomUUID() },
      body: JSON.stringify({
        name: "Ev",
        email: "EV@example.com",
        payment: "online",
        quote: ordinaryQuote(1),
      }),
    });
  expect([(await hold()).status, (await hold()).status, (await hold()).status]).toEqual([
    200, 200, 200,
  ]);
  expect(await (await hold()).json()).toEqual({ code: "TOO_MANY_ATTEMPTS" });
  const limited = await hold();
  expect(limited.status).toBe(429);
  expect(await limited.json()).toEqual({ code: "TOO_MANY_ATTEMPTS" });

  const guess = (code: string) =>
    app.request(`/api/performances/${event.id}/discount`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code }),
    });
  await guess("NOPE1");
  await guess("NOPE2");
  expect((await guess("NOPE3")).status).toBe(429);
});

test("a cancellation racing a scan on another connection either admits or voids, never both", async () => {
  const { event, doorBooking } = await setup("finance-race");
  const other = database.connect();
  try {
    for (let round = 0; round < 5; round++) {
      const booking = await doorBooking(1);
      await createDoorCommands(database.db).recordPayment(event.id, booking.id, door);
      const [ticket] = await database.db
        .select()
        .from(tickets)
        .where(eq(tickets.bookingId, booking.id));
      const [scan, cancel] = await Promise.all([
        createDoorCommands(other.db).checkIn(
          { performanceId: event.id, actorId: door, idempotencyKey: randomUUID() },
          { ticketId: ticket!.id },
        ),
        createBookingFinance(database.db).cancel(booking.id, organizer, randomUUID(), {
          refund: "none",
        }),
      ]);
      const admitted = scan.status === 200;
      const voided = !("code" in cancel);
      expect(admitted !== voided).toBe(true);
      if (!admitted) expect(scan.body).toMatchObject({ code: "TICKET_VOIDED" });
      if (!voided) expect(cancel).toEqual({ code: "TICKET_ADMITTED" });
    }
  } finally {
    await other.close();
  }
});
