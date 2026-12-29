import { MailError } from "@chalmers-choir/mail";
import { log } from "~/log";
import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { Database, Transaction } from "~/db/client";
import { bookings, tickets } from "~/features/bookings/tables";
import { onlineCheckouts } from "~/features/payments/tables";
import { performanceEventJoin, performanceLocation } from "~/features/events/performance";
import { events, performances } from "~/features/events/tables";
import type { TicketDeliveryContent } from "./copy";
import { composeTicketEmail, type TicketEmail, type TicketMailSettings } from "./email";
import { ticketDeliveries, type TicketDeliveryErrorCategory } from "./tables";

class RenderingError extends Error {}

function deliveryFailure(error: unknown): {
  category: TicketDeliveryErrorCategory;
  transient: boolean;
} {
  if (error instanceof RenderingError) return { category: "rendering", transient: false };
  if (!(error instanceof MailError)) return { category: "unknown", transient: true };
  return {
    category: error.category === "invalid_message" ? "message_rejected" : error.category,
    transient: error.transient,
  };
}

export interface TicketDeliveryWorkerOptions {
  send: (email: TicketEmail) => Promise<void>;
  mail: TicketMailSettings;
  /** Defaults to PostgreSQL time, which also stamps new deliveries, so host clock skew cannot hide them. */
  clock?: () => Date;
  /** How long a claim blocks other workers. It must exceed the SMTP timeouts. */
  leaseMs?: number;
  /** Attempts before a transient failure needs attention, including interrupted attempts. */
  maxAttempts?: number;
  pollIntervalMs?: number;
}

interface Claim {
  id: string;
  bookingId: string;
  attempts: number;
  claimToken: string;
}

/** Wait 30 s, 1, 2, 4 and 8 min between attempts, capped at 15 min. */
export function retryDelayMs(attempt: number) {
  return Math.min(30_000 * 2 ** (attempt - 1), 15 * 60_000);
}

/**
 * Read everything the email needs from one snapshot. An address correction replaces the Ticket codes
 * in the same transaction, so the new codes can never be paired with the earlier address.
 */
export function loadTicketDeliveryContent(
  db: Database,
  bookingId: string,
): Promise<TicketDeliveryContent> {
  return db.transaction((tx) => readTicketDeliveryContent(tx, bookingId), {
    isolationLevel: "repeatable read",
    accessMode: "read only",
  });
}

async function readTicketDeliveryContent(
  db: Transaction,
  bookingId: string,
): Promise<TicketDeliveryContent> {
  const [row] = await db
    .select({
      booking: bookings,
      performance: performances,
      event: events,
      live: onlineCheckouts.live,
    })
    .from(bookings)
    .leftJoin(onlineCheckouts, eq(onlineCheckouts.bookingId, bookings.id))
    .innerJoin(performances, eq(performances.id, bookings.performanceId))
    .innerJoin(events, performanceEventJoin)
    .where(eq(bookings.id, bookingId));
  if (!row) throw new Error("Missing Booking for Ticket delivery");
  const { booking, performance, event } = row;
  const issued = await db
    .select({
      number: tickets.number,
      scanCode: tickets.scanCode,
      priceClassName: tickets.priceClassName,
    })
    .from(tickets)
    .where(eq(tickets.bookingId, bookingId))
    .orderBy(asc(tickets.number));

  return {
    locale: booking.deliveryLocale,
    recipient: { name: booking.bookerName, email: booking.bookerEmail },
    booking: {
      reference: booking.reference,
      lines: booking.lines,
      currency: booking.currency,
      ...(booking.paidByUserId && { paidAtDoor: true }),
      ...(booking.molliePaymentId && { paidOnline: true, ...(!row.live && { testPayment: true }) }),
    },
    event: {
      title: event.title,
      summary: event.summary,
      paymentNote: event.paymentNote,
      location: performanceLocation(performance, event),
      startsAt: performance.startsAt,
      timeZone: performance.timeZone,
    },
    tickets: issued,
  };
}

export function createTicketDeliveryWorker(db: Database, options: TicketDeliveryWorkerOptions) {
  const {
    send,
    mail,
    clock,
    leaseMs = 2 * 60_000,
    maxAttempts = 6,
    pollIntervalMs = 10_000,
  } = options;

  async function currentTime() {
    if (clock) return clock();
    const [row] = await db.execute<{ now: string }>(sql`select statement_timestamp() as now`);
    if (!row) throw new Error("PostgreSQL returned no time");
    return new Date(row.now);
  }

  /** Claim the oldest due delivery, skipping rows another worker holds. */
  async function claimNext(): Promise<Claim | null> {
    const now = await currentTime();
    const due = db
      .select({ id: ticketDeliveries.id })
      .from(ticketDeliveries)
      .where(
        and(
          eq(ticketDeliveries.status, "queued"),
          lte(ticketDeliveries.nextAttemptAt, now),
          or(isNull(ticketDeliveries.claimedUntil), lte(ticketDeliveries.claimedUntil, now)),
        ),
      )
      .orderBy(asc(ticketDeliveries.nextAttemptAt), asc(ticketDeliveries.createdAt))
      .limit(1)
      .for("update", { skipLocked: true });

    const [claim] = await db
      .update(ticketDeliveries)
      .set({
        claimToken: randomUUID(),
        claimedUntil: new Date(now.getTime() + leaseMs),
        attempts: sql`${ticketDeliveries.attempts} + 1`,
        lastAttemptAt: now,
      })
      .where(inArray(ticketDeliveries.id, due))
      .returning({
        id: ticketDeliveries.id,
        bookingId: ticketDeliveries.bookingId,
        attempts: ticketDeliveries.attempts,
        claimToken: ticketDeliveries.claimToken,
      });
    if (!claim?.claimToken) return null;
    return { ...claim, claimToken: claim.claimToken };
  }

  async function settle(claim: Claim, values: Partial<typeof ticketDeliveries.$inferInsert>) {
    const settled = await db
      .update(ticketDeliveries)
      .set({ ...values, claimToken: null, claimedUntil: null })
      .where(
        and(eq(ticketDeliveries.id, claim.id), eq(ticketDeliveries.claimToken, claim.claimToken)),
      )
      .returning({ id: ticketDeliveries.id });
    if (settled.length === 0) {
      log.warn("ticket_delivery.claim_lost", { deliveryId: claim.id });
    }
  }

  async function deliver(claim: Claim) {
    if (claim.attempts > maxAttempts) {
      log.error("ticket_delivery.needs_attention", {
        deliveryId: claim.id,
        bookingId: claim.bookingId,
        category: "interrupted",
      });
      await settle(claim, { status: "needs_attention", errorCategory: "interrupted" });
      return;
    }
    try {
      const content = await loadTicketDeliveryContent(db, claim.bookingId);
      const email = await composeTicketEmail(content, mail).catch(() => {
        throw new RenderingError();
      });
      await send(email);
    } catch (error) {
      const failure = deliveryFailure(error);
      const retry = failure.transient && claim.attempts < maxAttempts;
      // needs_attention is an alert: an Organizer must resend or correct the address.
      log[retry ? "warn" : "error"](
        retry ? "ticket_delivery.retried" : "ticket_delivery.needs_attention",
        {
          deliveryId: claim.id,
          bookingId: claim.bookingId,
          attempt: claim.attempts,
          category: failure.category,
        },
      );
      await settle(claim, {
        status: retry ? "queued" : "needs_attention",
        errorCategory: failure.category,
        nextAttemptAt: new Date((await currentTime()).getTime() + retryDelayMs(claim.attempts)),
      });
      return;
    }
    log.info("email.sent", {
      type: "tickets",
      deliveryId: claim.id,
      bookingId: claim.bookingId,
      attempt: claim.attempts,
    });
    await settle(claim, {
      status: "accepted",
      acceptedAt: await currentTime(),
      errorCategory: null,
    });
  }

  let stopped = false;
  let running: Promise<void> | null = null;
  let rerun = false;
  let timer: ReturnType<typeof setInterval> | undefined;

  /** Process every due delivery and return how many were attempted. */
  async function runDue() {
    let processed = 0;
    for (let claim = await claimNext(); claim; claim = stopped ? null : await claimNext()) {
      await deliver(claim);
      processed++;
    }
    return processed;
  }

  /** Start a pass now, or queue one more pass if a pass is already running. */
  function wake() {
    if (stopped) return;
    if (running) {
      rerun = true;
      return;
    }
    running = (async () => {
      do {
        rerun = false;
        await runDue();
      } while (rerun && !stopped);
    })()
      .catch((error: unknown) => {
        log.error("ticket_delivery.pass_failed", { err: error });
      })
      .finally(() => {
        running = null;
      });
  }

  function start() {
    stopped = false;
    timer = setInterval(wake, pollIntervalMs);
    wake();
  }

  async function stop() {
    stopped = true;
    clearInterval(timer);
    await running;
  }

  return { claimNext, deliver, runDue, wake, start, stop };
}

export type TicketDeliveryWorker = ReturnType<typeof createTicketDeliveryWorker>;
