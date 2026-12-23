import { eq, sql } from "drizzle-orm";
import type { Database } from "~/db/client";
import { bookings, tickets } from "~/features/bookings/tables";
import { onlineCheckouts } from "~/features/payments/tables";
import { performanceEventJoin, performanceSelection, withEvent } from "./performance";
import { events, performances } from "./tables";

type PerformanceTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** Organizer mutations and Booking creation serialize on the same Performance row. */
export async function lockPerformance(tx: PerformanceTransaction, id: string) {
  // Queue behind earlier Organizer changes before reading ticket settings.
  // All writers acquire the Event first, then its Performance.
  const [owner] = await tx
    .select({ eventId: performances.eventId })
    .from(performances)
    .where(eq(performances.id, id));
  if (!owner) return null;
  await tx.select({ id: events.id }).from(events).where(eq(events.id, owner.eventId)).for("update");
  const [row] = await tx
    .select(performanceSelection)
    .from(performances)
    .innerJoin(events, performanceEventJoin)
    .where(eq(performances.id, id))
    .for("update", { of: performances });
  return row ? withEvent(row) : null;
}

export const performanceHasBookings = sql<boolean>`exists (
  select 1 from ${bookings} where bookings.performance_id = performances.id
  union all
  select 1 from ${onlineCheckouts} where online_checkouts.performance_id = performances.id
    and online_checkouts.status = 'pending' and online_checkouts.expires_at > statement_timestamp()
)`;

/**
 * Seats taken by Bookings. A void Ticket gives its seat back unless someone was admitted with it,
 * because that guest is in the hall.
 */
export const performanceReservedTicketCount = sql<number>`(
  select count(*) from ${tickets}
  inner join ${bookings} on bookings.id = tickets.booking_id
  where bookings.performance_id = performances.id
    and (tickets.voided_at is null or exists (
      select 1 from ticket_check_ins
      where ticket_check_ins.ticket_id = tickets.id and ticket_check_ins.undone_at is null
    ))
)`.mapWith(Number);

export const performanceCommittedAndHeldTicketCount =
  sql<number>`(${performanceReservedTicketCount} +
  coalesce((
    select sum(online_checkouts.quantity) from ${onlineCheckouts}
    where online_checkouts.performance_id = performances.id and online_checkouts.status = 'pending'
      and online_checkouts.expires_at > statement_timestamp()
  ), 0)
)`.mapWith(Number);
