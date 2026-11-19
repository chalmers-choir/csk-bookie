import { asc, DrizzleQueryError, eq } from "drizzle-orm";
import postgres from "postgres";
import type { Database } from "~/db/client";
import { getEventBookingState } from "./booking-state";
import type {
  EventConflictCode,
  OrganizerEvent,
  OrganizerEventInput,
  OrganizerEventPatch,
  organizerEventActionRoutes,
} from "./organizer-contracts";
import { eventHasBookings, eventReservedTicketCount, lockEvent } from "./reservations";
import { parseEventSchedule } from "./schedule";
import { toPublicEvent } from "./service";
import { events } from "./tables";

type EventAction = keyof typeof organizerEventActionRoutes;
type EventRow = typeof events.$inferSelect;
type EventChanges = Partial<typeof events.$inferInsert>;

type EventWriteFailure =
  | { status: 400; code: "INVALID_REQUEST" }
  | { status: 404; code: "EVENT_NOT_FOUND" }
  | { status: 409; code: EventConflictCode };

const invalidSchedule = { status: 400, code: "INVALID_REQUEST" } as const;
const missingEvent = { status: 404, code: "EVENT_NOT_FOUND" } as const;

function conflict(code: EventConflictCode) {
  return { status: 409, code } as const;
}

const organizerSelection = {
  event: events,
  hasBookings: eventHasBookings,
  reservedTicketCount: eventReservedTicketCount,
};

type OrganizerRow = { event: EventRow; hasBookings: boolean; reservedTicketCount: number };

function toOrganizerEvent(
  { event, hasBookings, reservedTicketCount }: OrganizerRow,
  now: Date,
): OrganizerEvent {
  return {
    ...toPublicEvent(event),
    id: event.id,
    status: event.status,
    bookingState: getEventBookingState(event, reservedTicketCount, now),
    bookingsPaused: event.bookingsPaused,
    capacity: event.capacity,
    reservedTicketCount,
    hasBookings,
    hasBeenPublished: event.firstPublishedAt !== null,
    publicPath: event.status === "published" ? `/events/${event.slug}` : null,
  };
}

function hasEventCopy(title: string, description: string) {
  return Boolean(title.trim() && description.trim());
}

function updateEvent(
  { event, hasBookings, reservedTicketCount }: OrganizerRow,
  { schedule, ...input }: OrganizerEventPatch,
  now: Date,
): EventChanges | EventWriteFailure {
  const times = schedule && parseEventSchedule(schedule);
  if (times === null) return invalidSchedule;

  const startsAtChanged = times && times.startsAt.getTime() !== event.startsAt.getTime();
  const timeZoneChanged = times && times.timeZone !== event.timeZone;
  const venueChanged = input.venue !== undefined && input.venue !== event.venue;
  const windowChanged =
    times &&
    (times.bookingOpensAt?.getTime() !== event.bookingOpensAt?.getTime() ||
      times.bookingClosesAt?.getTime() !== event.bookingClosesAt?.getTime());
  const { capacity } = input;
  const capacityChanged = capacity !== undefined && capacity !== event.capacity;

  if (
    event.firstPublishedAt &&
    ((input.slug !== undefined && input.slug !== event.slug) ||
      (input.currency !== undefined && input.currency !== event.currency))
  ) {
    return conflict("EVENT_SLUG_OR_CURRENCY_LOCKED");
  }
  if (hasBookings && (startsAtChanged || timeZoneChanged || venueChanged)) {
    return conflict("EVENT_PERFORMANCE_LOCKED");
  }
  if (event.status === "published" && (windowChanged || capacityChanged) && now >= event.startsAt) {
    return conflict("EVENT_ALREADY_STARTED");
  }
  if (capacityChanged && capacity < reservedTicketCount) {
    return conflict("EVENT_CAPACITY_BELOW_RESERVED");
  }
  if (
    event.status === "published" &&
    !hasEventCopy(input.title ?? event.title, input.description ?? event.description)
  ) {
    return conflict("EVENT_COPY_REQUIRED");
  }
  return { ...input, ...times };
}

function transitionEvent(
  { event, hasBookings }: OrganizerRow,
  action: EventAction,
  now: Date,
): EventChanges | EventWriteFailure {
  switch (action) {
    case "publish":
      if (!hasEventCopy(event.title, event.description)) return conflict("EVENT_COPY_REQUIRED");
      return { status: "published", firstPublishedAt: event.firstPublishedAt ?? now };
    case "unpublish":
      if (hasBookings) return conflict("EVENT_HAS_BOOKINGS");
      return { status: "draft" };
    case "pause":
    case "resume":
      if (event.status !== "published") return conflict("EVENT_NOT_PUBLISHED");
      return { bookingsPaused: action === "pause" };
  }
}

export function createOrganizerEvents(db: Database, clock: () => Date = () => new Date()) {
  async function find(id: string, connection: Pick<Database, "select"> = db) {
    const [row] = await connection.select(organizerSelection).from(events).where(eq(events.id, id));
    return row;
  }

  async function change(
    id: string,
    decide: (row: OrganizerRow, now: Date) => EventChanges | EventWriteFailure,
  ): Promise<{ event: OrganizerEvent } | EventWriteFailure> {
    try {
      return await db.transaction(async (tx) => {
        if (!(await lockEvent(tx, { id }))) return missingEvent;
        // After a lock wait, a new statement sees Bookings committed by the previous holder.
        const row = await find(id, tx);
        if (!row) return missingEvent;
        const now = clock();
        const changes = decide(row, now);
        if ("code" in changes) return changes;
        if (Object.keys(changes).length === 0) return { event: toOrganizerEvent(row, now) };
        const [event] = await tx.update(events).set(changes).where(eq(events.id, id)).returning();
        if (!event) return missingEvent;
        return { event: toOrganizerEvent({ ...row, event }, now) };
      });
    } catch (error) {
      if (
        error instanceof DrizzleQueryError &&
        error.cause instanceof postgres.PostgresError &&
        error.cause.code === "23505" &&
        error.cause.constraint_name === "events_slug_unique"
      ) {
        return conflict("EVENT_SLUG_IN_USE");
      }
      throw error;
    }
  }

  return {
    async list() {
      const rows = await db
        .select(organizerSelection)
        .from(events)
        .orderBy(asc(events.startsAt), asc(events.id));
      const now = clock();
      return rows.map((row) => toOrganizerEvent(row, now));
    },
    async get(id: string) {
      const row = await find(id);
      return row ? toOrganizerEvent(row, clock()) : null;
    },
    async preview(id: string) {
      const [event] = await db.select().from(events).where(eq(events.id, id));
      return event ? toPublicEvent(event) : null;
    },
    async create({ schedule, ...input }: OrganizerEventInput) {
      const times = parseEventSchedule(schedule);
      if (!times) return invalidSchedule;

      const [event] = await db
        .insert(events)
        .values({ ...input, ...times })
        .onConflictDoNothing({ target: events.slug })
        .returning();
      if (!event) return conflict("EVENT_SLUG_IN_USE");
      return {
        event: toOrganizerEvent({ event, hasBookings: false, reservedTicketCount: 0 }, clock()),
      };
    },
    update(id: string, input: OrganizerEventPatch) {
      return change(id, (row, now) => updateEvent(row, input, now));
    },
    transition(id: string, action: EventAction) {
      return change(id, (row, now) => transitionEvent(row, action, now));
    },
  };
}
