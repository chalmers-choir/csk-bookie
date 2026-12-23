import { inArray, and, asc, eq, ilike, isNull, or, sql } from "drizzle-orm";
import type { StaffActor } from "~/auth/staff";
import { staffActors } from "~/auth/tables";
import type { Database } from "~/db/client";
import { bookingTotalDue } from "~/features/bookings/price";
import { bookings, tickets } from "~/features/bookings/tables";
import { performanceReservedTicketCount } from "~/features/events/reservations";
import {
  locationSelection,
  performanceEventJoin,
  performanceLocation,
} from "~/features/events/performance";
import { events, performances } from "~/features/events/tables";
import type {
  DoorBooking,
  DoorBookingSummary,
  DoorCheckIn,
  DoorPayment,
  DoorTicket,
} from "./contracts";
import { orderDoorPerformances } from "./performance-order";
import { ticketCheckIns } from "./tables";

type Connection = Pick<Database, "select">;
type BookingRow = typeof bookings.$inferSelect;
type CheckInRow = typeof ticketCheckIns.$inferSelect;

export function toDoorPayment(
  booking: Pick<BookingRow, "lines" | "currency" | "paidAt" | "paidByUserId" | "voidedMinor">,
): DoorPayment {
  // Void Tickets are not collected at the door.
  const totalDueMinor = bookingTotalDue(booking.lines) - booking.voidedMinor;
  const state = totalDueMinor === 0 ? "not_required" : booking.paidAt ? "paid" : "due";
  return {
    state,
    totalDueMinor,
    amountDueMinor: state === "due" ? totalDueMinor : 0,
    currency: booking.currency,
    paidAt: booking.paidAt?.toISOString() ?? null,
    paidByStaffId: booking.paidByUserId,
  };
}

export function toDoorCheckIn(row: CheckInRow, displayName?: string | null): DoorCheckIn {
  return {
    id: row.id,
    checkedInAt: row.checkedInAt.toISOString(),
    checkedInByStaffId: row.checkedInByUserId,
    ...(displayName && { checkedInByStaffName: displayName }),
  };
}

const ticketCount = sql<number>`(
  select count(*) from ${tickets}
  where tickets.booking_id = bookings.id and tickets.voided_at is null
)`.mapWith(Number);

const checkedInCount = sql<number>`(
  select count(*) from ${ticketCheckIns}
  where ticket_check_ins.booking_id = bookings.id and ticket_check_ins.undone_at is null
)`.mapWith(Number);

const summarySelection = { booking: bookings, ticketCount, checkedInCount };

function toSummary(row: {
  booking: BookingRow;
  ticketCount: number;
  checkedInCount: number;
}): DoorBookingSummary {
  return {
    id: row.booking.id,
    reference: row.booking.reference,
    contactName: row.booking.bookerName,
    ticketCount: row.ticketCount,
    checkedInCount: row.checkedInCount,
    payment: toDoorPayment(row.booking),
  };
}

/** Read a Ticket's number and active check-in. */
export async function readDoorTicket(db: Connection, ticketId: string): Promise<DoorTicket> {
  const [row] = await db
    .select({
      id: tickets.id,
      number: tickets.number,
      priceClassName: tickets.priceClassName,
      voidedAt: tickets.voidedAt,
      checkIn: ticketCheckIns,
      staffName: staffActors.displayName,
    })
    .from(tickets)
    .leftJoin(
      ticketCheckIns,
      and(eq(ticketCheckIns.ticketId, tickets.id), isNull(ticketCheckIns.undoneAt)),
    )
    .leftJoin(staffActors, eq(staffActors.id, ticketCheckIns.checkedInByUserId))
    .where(eq(tickets.id, ticketId));
  if (!row) throw new Error("Missing Ticket");
  return {
    id: row.id,
    number: row.number,
    priceClassName: row.priceClassName,
    checkIn: row.checkIn && toDoorCheckIn(row.checkIn, row.staffName),
    ...(row.voidedAt && { voidedAt: row.voidedAt.toISOString() }),
  };
}

export function createDoorLookup(db: Database, clock: () => Date = () => new Date()) {
  return {
    /** Published Performances of ticketed Events that the Staff Actor can operate. */
    async listPerformances(actor: StaffActor) {
      const rows = await db
        .select({
          id: performances.id,
          title: events.title,
          ...locationSelection,
          startsAt: performances.startsAt,
          timeZone: performances.timeZone,
        })
        .from(performances)
        .innerJoin(events, performanceEventJoin)
        .where(
          and(
            eq(performances.status, "published"),
            eq(events.freeEntry, false),
            actor.role === "door" ? inArray(performances.id, actor.performanceIds) : undefined,
          ),
        );
      return orderDoorPerformances(rows, clock()).map((show) => ({
        id: show.id,
        title: show.title,
        ...performanceLocation(show.performance, show.event),
        startsAt: show.startsAt.toISOString(),
        timeZone: show.timeZone,
      }));
    },

    /** Door operations are available for published Performances of ticketed Events only. */
    async isDoorPerformance(performanceId: string) {
      const [row] = await db
        .select({ id: performances.id })
        .from(performances)
        .innerJoin(events, performanceEventJoin)
        .where(
          and(
            eq(performances.id, performanceId),
            eq(performances.status, "published"),
            eq(events.freeEntry, false),
          ),
        );
      return row !== undefined;
    },

    async getPerformanceStatus(performanceId: string) {
      const [event] = await db
        .select({
          title: events.title,
          startsAt: performances.startsAt,
          reservedTicketCount: performanceReservedTicketCount,
          checkedInCount: db.$count(
            ticketCheckIns,
            and(eq(ticketCheckIns.performanceId, performanceId), isNull(ticketCheckIns.undoneAt)),
          ),
        })
        .from(performances)
        .innerJoin(events, performanceEventJoin)
        .where(and(eq(performances.id, performanceId), eq(performances.status, "published")));
      if (!event) return null;
      return {
        ...event,
        startsAt: event.startsAt.toISOString(),
        verifiedAt: clock().toISOString(),
      };
    },

    async search(
      performanceId: string,
      query: string,
      limit: number,
      offset: number,
      after?: string,
    ) {
      const reference = query.toUpperCase();
      const namePattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
      const referenceRank = sql`${bookings.reference} <> ${reference}`;
      const contactName = sql`lower(${bookings.bookerName})`;
      const rows = await db
        .select(summarySelection)
        .from(bookings)
        .where(
          and(
            eq(bookings.performanceId, performanceId),
            query
              ? or(eq(bookings.reference, reference), ilike(bookings.bookerName, namePattern))
              : undefined,
            after
              ? sql`(${referenceRank}, ${contactName}, ${bookings.id}) > (
                select anchor.reference <> ${reference}, lower(anchor.booker_name), anchor.id
                from ${bookings} as anchor where anchor.performance_id = ${performanceId} and anchor.id = ${after}
              )`
              : undefined,
          ),
        )
        .orderBy(asc(referenceRank), asc(contactName), asc(bookings.id))
        .limit(limit + 1)
        .offset(after ? 0 : offset);
      const nextCursor = rows.length > limit ? rows[limit - 1]!.booking.id : undefined;
      return {
        bookings: rows.slice(0, limit).map(toSummary),
        nextOffset: nextCursor && !after ? offset + limit : null,
        ...(nextCursor && { nextCursor }),
      };
    },

    async getBooking(performanceId: string, bookingId: string): Promise<DoorBooking | null> {
      const [row] = await db
        .select(summarySelection)
        .from(bookings)
        .where(and(eq(bookings.id, bookingId), eq(bookings.performanceId, performanceId)));
      if (!row) return null;

      const ticketRows = await db
        .select({
          id: tickets.id,
          number: tickets.number,
          priceClassName: tickets.priceClassName,
          voidedAt: tickets.voidedAt,
        })
        .from(tickets)
        .where(eq(tickets.bookingId, bookingId))
        .orderBy(asc(tickets.number));
      const active = await db
        .select({ checkIn: ticketCheckIns, staffName: staffActors.displayName })
        .from(ticketCheckIns)
        .innerJoin(staffActors, eq(staffActors.id, ticketCheckIns.checkedInByUserId))
        .where(and(eq(ticketCheckIns.bookingId, bookingId), isNull(ticketCheckIns.undoneAt)));
      const activeByTicket = new Map(active.map((row) => [row.checkIn.ticketId, row]));
      return {
        ...toSummary(row),
        lines: row.booking.lines,
        tickets: ticketRows.map((ticket) => {
          const { voidedAt, ...rest } = ticket;
          const active = activeByTicket.get(ticket.id);
          return {
            ...rest,
            checkIn: active ? toDoorCheckIn(active.checkIn, active.staffName) : null,
            ...(voidedAt && { voidedAt: voidedAt.toISOString() }),
          };
        }),
      };
    },
  };
}

export type DoorLookup = ReturnType<typeof createDoorLookup>;
