import { eq, sql } from "drizzle-orm";
import type { Database } from "~/db/client";
import { bookings, onlineCheckouts, tickets } from "~/features/bookings/tables";
import { performanceConcertJoin, performanceSelection, withConcert } from "./performance";
import { concertEvents, events } from "./tables";

type EventTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** Organizer mutations and Booking creation serialize on the same Event row. */
export async function lockEvent(tx: EventTransaction, key: { id: string } | { slug: string }) {
  const [event] = await tx
    .select(performanceSelection)
    .from(events)
    .innerJoin(concertEvents, performanceConcertJoin)
    .where("id" in key ? eq(events.id, key.id) : eq(events.slug, key.slug))
    .for("update", { of: events });
  return event ? withConcert(event) : null;
}

export const eventHasBookings = sql<boolean>`exists (
  select 1 from ${bookings} where bookings.event_id = events.id
  union all
  select 1 from ${onlineCheckouts} where online_checkouts.event_id = events.id
    and online_checkouts.status = 'pending' and online_checkouts.expires_at > statement_timestamp()
)`;

export const eventReservedTicketCount = sql<number>`(
  select count(*) from ${tickets}
  inner join ${bookings} on bookings.id = tickets.booking_id
  where bookings.event_id = events.id
)`.mapWith(Number);

export const eventCommittedAndHeldTicketCount = sql<number>`(${eventReservedTicketCount} +
  coalesce((
    select sum(online_checkouts.quantity) from ${onlineCheckouts}
    where online_checkouts.event_id = events.id and online_checkouts.status = 'pending'
      and online_checkouts.expires_at > statement_timestamp()
  ), 0)
)`.mapWith(Number);
