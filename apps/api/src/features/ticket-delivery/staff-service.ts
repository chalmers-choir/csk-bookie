import { recordAudit } from "~/features/audit/record";
import { and, desc, eq } from "drizzle-orm";
import type { Database } from "~/db/client";
import { bookings } from "~/features/bookings/tables";
import type { TicketDeliverySummary } from "./staff-contracts";
import { ticketDeliveries } from "./tables";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

async function summarize(
  db: Database | Transaction,
  booking: typeof bookings.$inferSelect,
): Promise<TicketDeliverySummary> {
  const rows = await db
    .select()
    .from(ticketDeliveries)
    .where(eq(ticketDeliveries.bookingId, booking.id))
    .orderBy(desc(ticketDeliveries.createdAt), desc(ticketDeliveries.id));
  const [latest] = rows;
  if (!latest) throw new Error("Booking has no Ticket delivery");

  return {
    bookingId: booking.id,
    bookingReference: booking.reference,
    recipientEmail: booking.bookerEmail,
    deliveryLocale: booking.deliveryLocale,
    status: latest.status,
    deliveries: rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      status: row.status,
      requestedAt: row.createdAt.toISOString(),
      requestedByStaffId: row.requestedByUserId,
      attempts: row.attempts,
      lastAttemptAt: row.lastAttemptAt?.toISOString() ?? null,
      nextAttemptAt: row.status === "queued" ? row.nextAttemptAt.toISOString() : null,
      acceptedAt: row.acceptedAt?.toISOString() ?? null,
      errorCategory: row.errorCategory,
    })),
  };
}

/**
 * Organizer view of a Booking's Ticket deliveries. `onQueued` runs after a resend commits so a
 * worker can pick it up without waiting for its next poll.
 */
export function createTicketDeliveries(
  db: Database,
  { onQueued = () => {} }: { onQueued?: () => void } = {},
) {
  async function get(bookingId: string) {
    const [booking] = await db.select().from(bookings).where(eq(bookings.id, bookingId));
    return booking ? summarize(db, booking) : null;
  }

  /**
   * Queue the original Tickets again unless a delivery for the Booking is still queued. With
   * `email`, first replace the recipient address and record who did it.
   */
  async function resend(bookingId: string, organizerId: string, email?: string) {
    const result = await db.transaction(async (tx) => {
      let [booking] = await tx
        .select()
        .from(bookings)
        .where(eq(bookings.id, bookingId))
        .for("update");
      if (!booking) return null;
      if (booking.cancelledAt) return { status: 409 as const };
      if (email !== undefined && email !== booking.bookerEmail) {
        [booking] = await tx
          .update(bookings)
          .set({ bookerEmail: email })
          .where(eq(bookings.id, bookingId))
          .returning();
        if (!booking) throw new Error("Booking changed under its lock");
        await recordAudit(tx, {
          kind: "booking_email_corrected",
          actorId: organizerId,
          bookingId,
          performanceId: booking.performanceId,
        });
      }

      const [queued] = await tx
        .select({ id: ticketDeliveries.id })
        .from(ticketDeliveries)
        .where(
          and(eq(ticketDeliveries.bookingId, booking.id), eq(ticketDeliveries.status, "queued")),
        )
        .limit(1);
      if (!queued) {
        await tx
          .insert(ticketDeliveries)
          .values({ bookingId: booking.id, kind: "resend", requestedByUserId: organizerId });
      }
      return {
        status: queued ? (200 as const) : (202 as const),
        summary: await summarize(tx, booking),
      };
    });
    if (result?.status === 202) onQueued();
    return result;
  }

  const correctRecipient = (bookingId: string, organizerId: string, email: string) =>
    resend(bookingId, organizerId, email);

  return { get, resend, correctRecipient };
}

export type TicketDeliveries = ReturnType<typeof createTicketDeliveries>;
