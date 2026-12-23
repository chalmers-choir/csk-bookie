import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { staffActors } from "~/auth/tables";
import type { Database, Transaction } from "~/db/client";
import { recordAudit } from "~/features/audit/record";
import { auditEvents } from "~/features/audit/tables";
import { bookingTotalDue, ticketLineClassIds, ticketUnitPrices } from "~/features/bookings/price";
import { bookings, tickets, type TicketVoidReason } from "~/features/bookings/tables";
import { discountCodes } from "~/features/discounts/tables";
import { ticketCheckIns } from "~/features/door/tables";
import { log } from "~/log";
import {
  type CheckoutProvider,
  type ProviderRefund,
  isProviderRejection,
  toAmount,
  toMinor,
} from "./mollie";
import {
  cancellations,
  committedRefundStatuses,
  refunds,
  refundStatuses,
  type RefundStatus,
} from "./tables";

type Booking = typeof bookings.$inferSelect;
type Refund = typeof refunds.$inferSelect;
export type RefundChoice = "mollie" | "manual" | "none";
export type CancelFailure =
  | "BOOKING_NOT_FOUND"
  | "IDEMPOTENCY_CONFLICT"
  | "UNKNOWN_TICKET"
  | "TICKET_ALREADY_VOID"
  | "TICKET_ADMITTED"
  | "NOTHING_TO_REFUND"
  | "REFUND_UNAVAILABLE"
  | "REFUND_EXCEEDS_PAYMENT";

const openStatuses: RefundStatus[] = ["requested", "queued", "pending", "processing"];

function asRefundStatus(status: string): RefundStatus {
  return (refundStatuses as readonly string[]).includes(status)
    ? (status as RefundStatus)
    : "pending";
}

/** What the guest paid, minus refunds that have left or are leaving and chargebacks. */
function refundable(booking: Booking, rows: Refund[]) {
  if (!booking.paidAt) return 0;
  const committed = rows
    .filter((row) => committedRefundStatuses.includes(row.status))
    .reduce((sum, row) => sum + row.amountMinor, 0);
  return Math.max(0, bookingTotalDue(booking.lines) - committed - booking.chargedBackMinor);
}

export function paymentState(booking: Booking, rows: Refund[]) {
  const total = bookingTotalDue(booking.lines);
  if (total === 0) return "not_required" as const;
  if (!booking.paidAt) return "due" as const;
  if (booking.chargedBackMinor > 0) return "charged_back" as const;
  const refunded = rows
    .filter((row) => committedRefundStatuses.includes(row.status))
    .reduce((sum, row) => sum + row.amountMinor, 0);
  if (refunded === 0) return "paid" as const;
  return refunded >= total ? ("refunded" as const) : ("partially_refunded" as const);
}

async function lockBooking(tx: Transaction, id: string) {
  const [booking] = await tx.select().from(bookings).where(eq(bookings.id, id)).for("update");
  return booking;
}

/**
 * Void the given Tickets of a locked Booking. Their seats and discounted places return to sale,
 * their price is no longer due, and the Booking closes once nothing valid is left.
 */
async function voidTickets(
  tx: Transaction,
  booking: Booking,
  numbers: number[],
  reason: TicketVoidReason,
  actorId: string | null,
) {
  if (numbers.length === 0) return;
  const prices = ticketUnitPrices(booking.lines);
  const classIds = ticketLineClassIds(booking.lines);
  let discountClassId: string | undefined;
  if (booking.discountCodeId) {
    [{ priceClassId: discountClassId } = { priceClassId: undefined }] = await tx
      .select({ priceClassId: discountCodes.priceClassId })
      .from(discountCodes)
      .where(eq(discountCodes.id, booking.discountCodeId));
  }
  await tx
    .update(tickets)
    .set({ voidedAt: sql`statement_timestamp()`, voidReason: reason, voidedByUserId: actorId })
    .where(
      and(
        eq(tickets.bookingId, booking.id),
        inArray(tickets.number, numbers),
        isNull(tickets.voidedAt),
      ),
    );
  const [{ remaining } = { remaining: 0 }] = await tx
    .select({ remaining: sql<number>`count(*)`.mapWith(Number) })
    .from(tickets)
    .where(and(eq(tickets.bookingId, booking.id), isNull(tickets.voidedAt)));
  const released = numbers.filter((n) => classIds[n - 1] === discountClassId).length;
  await tx
    .update(bookings)
    .set({
      voidedMinor: sql`${bookings.voidedMinor} + ${numbers.reduce((sum, n) => sum + (prices[n - 1] ?? 0), 0)}`,
      releasedDiscountQuantity: sql`${bookings.releasedDiscountQuantity} + ${released}`,
      ...(remaining === 0 && { cancelledAt: sql`statement_timestamp()` }),
    })
    .where(eq(bookings.id, booking.id));
}

async function openReview(tx: Transaction, booking: Booking, reason: Booking["reviewReason"]) {
  if (!reason || booking.reviewReason) return;
  await tx
    .update(bookings)
    .set({ reviewReason: reason, reviewOpenedAt: sql`statement_timestamp()` })
    .where(eq(bookings.id, booking.id));
  booking.reviewReason = reason;
  await recordAudit(tx, {
    kind: "review_opened",
    bookingId: booking.id,
    performanceId: booking.performanceId,
    details: { reason },
  });
  // An alert: an Organizer must decide what happens to this Booking's money.
  log.error("payment.review_opened", { bookingId: booking.id, reason });
}

function fingerprint(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

/**
 * Refunds, cancellations and payment synchronization for one Booking. Every write locks the Booking
 * row first, so cancellations, check-ins, door payments and Mollie updates for the same Booking
 * apply one at a time.
 */
export function createBookingFinance(
  db: Database,
  { provider }: { provider?: CheckoutProvider } = {},
) {
  async function summary(bookingId: string) {
    const [booking] = await db.select().from(bookings).where(eq(bookings.id, bookingId));
    if (!booking) return null;
    const [ticketRows, refundRows, history, admitted] = await Promise.all([
      db
        .select({
          number: tickets.number,
          priceClassName: tickets.priceClassName,
          voidedAt: tickets.voidedAt,
          voidReason: tickets.voidReason,
        })
        .from(tickets)
        .where(eq(tickets.bookingId, bookingId))
        .orderBy(asc(tickets.number)),
      db
        .select()
        .from(refunds)
        .where(eq(refunds.bookingId, bookingId))
        .orderBy(asc(refunds.createdAt)),
      db
        .select({ event: auditEvents, staffName: staffActors.displayName })
        .from(auditEvents)
        .leftJoin(staffActors, eq(staffActors.id, auditEvents.actorId))
        .where(eq(auditEvents.bookingId, bookingId))
        .orderBy(desc(auditEvents.occurredAt))
        .limit(50),
      db
        .select({ ticketId: ticketCheckIns.ticketId, number: tickets.number })
        .from(ticketCheckIns)
        .innerJoin(tickets, eq(tickets.id, ticketCheckIns.ticketId))
        .where(and(eq(ticketCheckIns.bookingId, bookingId), isNull(ticketCheckIns.undoneAt))),
    ]);
    const prices = ticketUnitPrices(booking.lines);
    const admittedNumbers = new Set(admitted.map((row) => row.number));
    return {
      bookingId: booking.id,
      reference: booking.reference,
      currency: booking.currency,
      totalMinor: bookingTotalDue(booking.lines),
      paymentMethod: booking.molliePaymentId
        ? ("online" as const)
        : booking.paidByUserId
          ? ("door" as const)
          : null,
      paymentState: paymentState(booking, refundRows),
      refundableMinor: refundable(booking, refundRows),
      chargedBackMinor: booking.chargedBackMinor,
      cancelledAt: booking.cancelledAt?.toISOString() ?? null,
      review: booking.reviewReason
        ? { reason: booking.reviewReason, openedAt: booking.reviewOpenedAt!.toISOString() }
        : null,
      onlineRefunds: !!provider && !!booking.molliePaymentId,
      tickets: ticketRows.map((ticket) => ({
        number: ticket.number,
        priceClassName: ticket.priceClassName,
        priceMinor: prices[ticket.number - 1] ?? 0,
        admitted: admittedNumbers.has(ticket.number),
        voidedAt: ticket.voidedAt?.toISOString() ?? null,
        voidReason: ticket.voidReason,
      })),
      refunds: refundRows.map((row) => ({
        id: row.id,
        method: row.method,
        amountMinor: row.amountMinor,
        status: row.status,
        requestedByStaffId: row.requestedByUserId,
        createdAt: row.createdAt.toISOString(),
      })),
      history: history.map(({ event, staffName }) => ({
        kind: event.kind,
        occurredAt: event.occurredAt.toISOString(),
        actor: event.actorId ? (staffName ?? "Staff") : "Bookie",
        details: event.details,
      })),
    };
  }

  /** Ask Mollie for a refund that Bookie has recorded but Mollie has not confirmed. */
  async function submitRefund(refundId: string) {
    if (!provider) return;
    const [row] = await db
      .select({ refund: refunds, paymentId: bookings.molliePaymentId, currency: bookings.currency })
      .from(refunds)
      .innerJoin(bookings, eq(bookings.id, refunds.bookingId))
      .where(eq(refunds.id, refundId));
    if (!row?.paymentId || row.refund.method !== "mollie" || row.refund.mollieRefundId) return;
    const { refund, paymentId } = row;

    let created: ProviderRefund | undefined;
    try {
      // A lost response leaves the refund at Mollie with our id in its metadata. Adopt it.
      created =
        (await provider.listRefunds(paymentId)).find((found) => found.metadata === refund.id) ??
        (await provider.refund({
          paymentId,
          refundId: refund.id,
          amount: toAmount(refund.amountMinor, row.currency),
        }));
    } catch (error) {
      if (!isProviderRejection(error)) {
        log.warn("refund.retried", { refundId, err: error });
        return;
      }
      log.error("refund.refused", { refundId, bookingId: refund.bookingId, err: error });
      await db.transaction(async (tx) => {
        const booking = await lockBooking(tx, refund.bookingId);
        if (!booking) return;
        const [failed] = await tx
          .update(refunds)
          .set({ status: "failed", updatedAt: sql`statement_timestamp()` })
          .where(and(eq(refunds.id, refundId), eq(refunds.status, "requested")))
          .returning();
        if (!failed) return;
        await recordAudit(tx, {
          kind: "refund_updated",
          bookingId: booking.id,
          details: { refundId, status: "failed" },
        });
        await openReview(tx, booking, "refund_failed");
      });
      return;
    }
    await db.transaction(async (tx) => {
      const booking = await lockBooking(tx, refund.bookingId);
      if (!booking) return;
      const status = asRefundStatus(created.status);
      const [saved] = await tx
        .update(refunds)
        .set({ mollieRefundId: created.id, status, updatedAt: sql`statement_timestamp()` })
        .where(and(eq(refunds.id, refundId), isNull(refunds.mollieRefundId)))
        .returning();
      if (saved)
        await recordAudit(tx, {
          kind: "refund_updated",
          bookingId: booking.id,
          details: { refundId, status },
        });
      if (saved && (status === "failed" || status === "canceled"))
        await openReview(tx, booking, "refund_failed");
    });
  }

  async function cancel(
    bookingId: string,
    actorId: string,
    idempotencyKey: string,
    input: { ticketNumbers?: number[]; refund: RefundChoice },
  ): Promise<{ code: CancelFailure } | { replayed: boolean; refundId: string | null }> {
    const requestFingerprint = fingerprint(input);
    const result = await db.transaction(async (tx) => {
      const booking = await lockBooking(tx, bookingId);
      if (!booking) return { code: "BOOKING_NOT_FOUND" as const };

      const [previous] = await tx
        .select()
        .from(cancellations)
        .where(
          and(
            eq(cancellations.bookingId, bookingId),
            eq(cancellations.idempotencyKey, idempotencyKey),
          ),
        );
      if (previous) {
        return previous.requestFingerprint === requestFingerprint
          ? { replayed: true, refundId: previous.refundId }
          : { code: "IDEMPOTENCY_CONFLICT" as const };
      }

      const ticketRows = await tx
        .select({ id: tickets.id, number: tickets.number, voidedAt: tickets.voidedAt })
        .from(tickets)
        .where(eq(tickets.bookingId, bookingId));
      const admitted = new Set(
        (
          await tx
            .select({ ticketId: ticketCheckIns.ticketId })
            .from(ticketCheckIns)
            .where(and(eq(ticketCheckIns.bookingId, bookingId), isNull(ticketCheckIns.undoneAt)))
        ).map((row) => row.ticketId),
      );
      const byNumber = new Map(ticketRows.map((ticket) => [ticket.number, ticket]));
      const numbers = [
        ...new Set(
          input.ticketNumbers ?? ticketRows.filter((t) => !t.voidedAt).map((t) => t.number),
        ),
      ].sort((a, b) => a - b);
      if (numbers.length === 0) return { code: "TICKET_ALREADY_VOID" as const };
      for (const number of numbers) {
        const ticket = byNumber.get(number);
        if (!ticket) return { code: "UNKNOWN_TICKET" as const };
        if (ticket.voidedAt) return { code: "TICKET_ALREADY_VOID" as const };
        // The guest is inside. Undo the check-in first if it was a mistake.
        if (admitted.has(ticket.id)) return { code: "TICKET_ADMITTED" as const };
      }

      const prices = ticketUnitPrices(booking.lines);
      const amountMinor = numbers.reduce((sum, n) => sum + (prices[n - 1] ?? 0), 0);
      let refundId: string | null = null;
      if (input.refund !== "none") {
        const refundRows = await tx.select().from(refunds).where(eq(refunds.bookingId, bookingId));
        if (!booking.paidAt || amountMinor === 0) return { code: "NOTHING_TO_REFUND" as const };
        if (input.refund === "mollie" && (!provider || !booking.molliePaymentId))
          return { code: "REFUND_UNAVAILABLE" as const };
        if (amountMinor > refundable(booking, refundRows))
          return { code: "REFUND_EXCEEDS_PAYMENT" as const };
        const [refund] = await tx
          .insert(refunds)
          .values({
            bookingId,
            method: input.refund,
            amountMinor,
            status: input.refund === "manual" ? "refunded" : "requested",
            requestedByUserId: actorId,
          })
          .returning();
        refundId = refund!.id;
      }

      await voidTickets(tx, booking, numbers, "cancelled", actorId);
      await tx.insert(cancellations).values({
        bookingId,
        idempotencyKey,
        requestFingerprint,
        ticketNumbers: numbers,
        refundId,
        createdByUserId: actorId,
      });
      await recordAudit(tx, {
        kind: "booking_cancelled",
        actorId,
        bookingId,
        performanceId: booking.performanceId,
        details: { ticketNumbers: numbers, refund: input.refund },
      });
      if (refundId)
        await recordAudit(tx, {
          kind: "refund_requested",
          actorId,
          bookingId,
          performanceId: booking.performanceId,
          details: { refundId, method: input.refund, amountMinor },
        });
      return { replayed: false, refundId };
    });
    if ("refundId" in result && result.refundId && input.refund === "mollie")
      await submitRefund(result.refundId);
    return result;
  }

  /**
   * Read the Booking's payment from Mollie and apply what changed there: refund progress, refunds
   * made in the dashboard, and chargebacks. A refund or chargeback of the whole payment voids the
   * Tickets nobody has used. Anything Bookie cannot settle on its own opens a review.
   */
  async function syncPayment(bookingId: string) {
    const [current] = await db.select().from(bookings).where(eq(bookings.id, bookingId));
    if (!provider || !current?.molliePaymentId) return false;
    const paymentId = current.molliePaymentId;
    const [payment, found] = await Promise.all([
      provider.get(paymentId),
      provider.listRefunds(paymentId),
    ]);
    if (payment.id !== paymentId) throw new Error("Mollie returned another payment");

    await db.transaction(async (tx) => {
      const booking = await lockBooking(tx, bookingId);
      if (!booking) return;
      const known = await tx.select().from(refunds).where(eq(refunds.bookingId, bookingId));
      let externalRefund = false;

      for (const remote of found) {
        const status = asRefundStatus(remote.status);
        const mine = known.find(
          (row) => row.mollieRefundId === remote.id || row.id === remote.metadata,
        );
        if (mine) {
          if (mine.status === status && mine.mollieRefundId === remote.id) continue;
          await tx
            .update(refunds)
            .set({ status, mollieRefundId: remote.id, updatedAt: sql`statement_timestamp()` })
            .where(eq(refunds.id, mine.id));
          mine.status = status;
          await recordAudit(tx, {
            kind: "refund_updated",
            bookingId,
            details: { refundId: mine.id, status },
          });
          if (status === "failed" || status === "canceled")
            await openReview(tx, booking, "refund_failed");
          continue;
        }
        const [inserted] = await tx
          .insert(refunds)
          .values({
            bookingId,
            method: "mollie",
            amountMinor: toMinor(remote.amount),
            status,
            mollieRefundId: remote.id,
          })
          .onConflictDoNothing()
          .returning();
        if (!inserted) continue;
        known.push(inserted);
        externalRefund = true;
        await recordAudit(tx, {
          kind: "refund_detected",
          bookingId,
          performanceId: booking.performanceId,
          details: { refundId: inserted.id, amountMinor: inserted.amountMinor, status },
        });
      }

      const chargedBack = toMinor(payment.amountChargedBack);
      const newChargeback = chargedBack > booking.chargedBackMinor;
      if (chargedBack !== booking.chargedBackMinor) {
        booking.chargedBackMinor = chargedBack;
        await recordAudit(tx, {
          kind: "chargeback_detected",
          bookingId,
          performanceId: booking.performanceId,
          details: { chargedBackMinor: chargedBack },
        });
      }
      await tx
        .update(bookings)
        .set({ chargedBackMinor: chargedBack, paymentCheckedAt: sql`statement_timestamp()` })
        .where(eq(bookings.id, bookingId));

      const total = bookingTotalDue(booking.lines);
      const amountMatches =
        toMinor(payment.amount) === total && payment.amount.currency === booking.currency;
      if (!amountMatches) await openReview(tx, booking, "amount_mismatch");
      if (!externalRefund && !newChargeback) return;

      // Money for the whole Booking went back: its unused Tickets must not admit anyone.
      if (refundable(booking, known) === 0) {
        const open = await tx
          .select({ id: tickets.id, number: tickets.number })
          .from(tickets)
          .where(and(eq(tickets.bookingId, bookingId), isNull(tickets.voidedAt)));
        const admitted = new Set(
          (
            await tx
              .select({ ticketId: ticketCheckIns.ticketId })
              .from(ticketCheckIns)
              .where(and(eq(ticketCheckIns.bookingId, bookingId), isNull(ticketCheckIns.undoneAt)))
          ).map((row) => row.ticketId),
        );
        await voidTickets(
          tx,
          booking,
          open.filter((t) => !admitted.has(t.id)).map((t) => t.number),
          newChargeback ? "charged_back" : "refunded",
          null,
        );
        // A full refund nobody used is settled. Admitted guests or a chargeback need a person.
        if (newChargeback || admitted.size > 0)
          await openReview(tx, booking, newChargeback ? "chargeback" : "external_refund");
      } else {
        // A partial refund in the dashboard names no Tickets. An Organizer decides which to void.
        await openReview(tx, booking, newChargeback ? "chargeback" : "external_refund");
      }
    });
    return true;
  }

  async function resolveReview(bookingId: string, actorId: string, note: string) {
    return db.transaction(async (tx) => {
      const booking = await lockBooking(tx, bookingId);
      if (!booking) return null;
      if (!booking.reviewReason) return false;
      await tx
        .update(bookings)
        .set({ reviewReason: null, reviewOpenedAt: null })
        .where(eq(bookings.id, bookingId));
      await recordAudit(tx, {
        kind: "review_resolved",
        actorId,
        bookingId,
        performanceId: booking.performanceId,
        details: { reason: booking.reviewReason, note },
      });
      return true;
    });
  }

  /** Refunds Bookie recorded but could not hand to Mollie, and refunds Mollie is still paying. */
  async function openRefunds(limit = 50) {
    return db
      .select({ id: refunds.id, bookingId: refunds.bookingId, status: refunds.status })
      .from(refunds)
      .where(
        and(
          inArray(refunds.status, openStatuses),
          eq(refunds.method, "mollie"),
          sql`${refunds.updatedAt} < statement_timestamp() - interval '1 minute'`,
        ),
      )
      .orderBy(asc(refunds.updatedAt))
      .limit(limit);
  }

  return { summary, cancel, submitRefund, syncPayment, resolveReview, openRefunds };
}

export type BookingFinance = ReturnType<typeof createBookingFinance>;
