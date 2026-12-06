import { and, inArray, sql, asc, DrizzleQueryError, eq } from "drizzle-orm";
import postgres from "postgres";
import type { Database } from "~/db/client";
import type {
  EventConflictCode,
  OrganizerEvent,
  OrganizerEventInput,
  OrganizerEventPatch,
  organizerEventActionRoutes,
} from "./organizer-contracts";
import { eventHasBookings, eventCommittedAndHeldTicketCount, lockEvent } from "./reservations";
import { formatEventSchedule, parseEventSchedule } from "./schedule";
import { toPublicEvent } from "./service";
import {
  createStandalonePerformance,
  performanceConcertJoin,
  performanceSelection,
  withConcert,
  type Performance,
} from "./performance";
import { concertEvents, events } from "./tables";

type EventAction = keyof typeof organizerEventActionRoutes;
type EventChanges = Partial<typeof events.$inferInsert> & {
  shared?: Partial<typeof concertEvents.$inferInsert>;
};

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
  ...performanceSelection,
  hasBookings: eventHasBookings,
  reservedTicketCount: eventCommittedAndHeldTicketCount,
};

type OrganizerRow = { event: Performance; hasBookings: boolean; reservedTicketCount: number };

function toOrganizerEvent(
  { event, hasBookings, reservedTicketCount }: OrganizerRow,
  now: Date,
): OrganizerEvent {
  return {
    ...toPublicEvent(event, reservedTicketCount, now),
    id: event.id,
    concertId: event.concertId,
    concertSlug: event.concertSlug,
    concertHasBeenPublished: event.concertFirstPublishedAt !== null,
    status: event.status,
    bookingsPaused: event.bookingsPaused,
    capacity: event.capacity,
    reservedTicketCount,
    hasBookings,
    hasBeenPublished: event.firstPublishedAt !== null,
    publicPath:
      event.status === "published"
        ? event.slug === event.concertSlug
          ? `/events/${event.concertSlug}`
          : `/events/${event.concertSlug}?performance=${event.slug}`
        : null,
    schedule: formatEventSchedule(event),
  };
}

function hasEventCopy(title: string, description: string) {
  return Boolean(title.trim() && description.trim());
}

function updateEvent(
  { event, hasBookings, reservedTicketCount }: OrganizerRow,
  {
    schedule,
    slug,
    title,
    description,
    priceClasses,
    allowReservations,
    currency,
    ...input
  }: OrganizerEventPatch,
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
    event.concertFirstPublishedAt &&
    ((slug !== undefined && slug !== event.concertSlug && slug !== event.slug) ||
      (currency !== undefined && currency !== event.currency))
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
    event.concertFirstPublishedAt &&
    !hasEventCopy(title ?? event.title, description ?? event.description)
  ) {
    return conflict("EVENT_COPY_REQUIRED");
  }
  const nextSlug = slug === event.slug && event.slug !== event.concertSlug ? undefined : slug;
  return {
    ...input,
    ...times,
    ...(nextSlug && event.slug === event.concertSlug && { slug: nextSlug }),
    shared: { slug: nextSlug, title, description, priceClasses, allowReservations, currency },
  };
}

function transitionEvent(
  { event, hasBookings }: OrganizerRow,
  action: EventAction,
  now: Date,
): EventChanges | EventWriteFailure {
  switch (action) {
    case "publish":
      if (!hasEventCopy(event.title, event.description)) return conflict("EVENT_COPY_REQUIRED");
      return {
        status: "published",
        firstPublishedAt: event.firstPublishedAt ?? now,
        shared: { firstPublishedAt: event.concertFirstPublishedAt ?? now },
      };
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
    const [row] = await connection
      .select(organizerSelection)
      .from(events)
      .innerJoin(concertEvents, performanceConcertJoin)
      .where(eq(events.id, id));
    return row && { ...row, event: withConcert(row) };
  }

  async function change(
    id: string,
    decide: (row: OrganizerRow, now: Date) => EventChanges | EventWriteFailure,
  ): Promise<{ event: OrganizerEvent } | EventWriteFailure> {
    try {
      return await db.transaction(async (tx) => {
        const [performance] = await tx
          .select({ concertId: events.concertId })
          .from(events)
          .where(eq(events.id, id));
        if (!performance) return missingEvent;
        await tx
          .select({ id: concertEvents.id })
          .from(concertEvents)
          .where(eq(concertEvents.id, performance.concertId))
          .for("update");
        if (!(await lockEvent(tx, { id }))) return missingEvent;
        // After a lock wait, a new statement sees Bookings committed by the previous holder.
        const row = await find(id, tx);
        if (!row) return missingEvent;
        const now = clock();
        const changes = decide(row, now);
        if ("code" in changes) return changes;
        const { shared, ...performanceChanges } = changes;
        if (shared && Object.values(shared).some((value) => value !== undefined)) {
          await tx
            .update(concertEvents)
            .set(shared)
            .where(eq(concertEvents.id, performance.concertId));
        }
        if (Object.values(performanceChanges).some((value) => value !== undefined)) {
          await tx.update(events).set(performanceChanges).where(eq(events.id, id));
        }
        const updated = await find(id, tx);
        return updated ? { event: toOrganizerEvent(updated, now) } : missingEvent;
      });
    } catch (error) {
      if (
        error instanceof DrizzleQueryError &&
        error.cause instanceof postgres.PostgresError &&
        error.cause.code === "23505" &&
        ["events_slug_unique", "concert_events_slug_key"].includes(
          error.cause.constraint_name ?? "",
        )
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
        .innerJoin(concertEvents, performanceConcertJoin)
        .orderBy(asc(events.startsAt), asc(events.id));
      const now = clock();
      return rows.map((row) => toOrganizerEvent({ ...row, event: withConcert(row) }, now));
    },
    async get(id: string) {
      const row = await find(id);
      return row ? toOrganizerEvent(row, clock()) : null;
    },
    async preview(id: string) {
      const row = await find(id);
      return row ? toPublicEvent(row.event, row.reservedTicketCount, clock()) : null;
    },
    async create({ schedule, ...input }: OrganizerEventInput) {
      const times = parseEventSchedule(schedule);
      if (!times) return invalidSchedule;

      if ("concertId" in input) {
        const [concert] = await db
          .select()
          .from(concertEvents)
          .where(eq(concertEvents.id, input.concertId));
        if (!concert) return missingEvent;
        const [performance] = await db
          .insert(events)
          .values({ ...input, ...times, slug: crypto.randomUUID() })
          .returning();
        if (!performance) throw new Error("Performance creation did not return a row");
        return {
          event: toOrganizerEvent(
            {
              event: withConcert({ performance, concert }),
              hasBookings: false,
              reservedTicketCount: 0,
            },
            clock(),
          ),
        };
      }
      const event = await createStandalonePerformance(db, { ...input, ...times });
      if (!event) return conflict("EVENT_SLUG_IN_USE");
      return {
        event: toOrganizerEvent({ event, hasBookings: false, reservedTicketCount: 0 }, clock()),
      };
    },
    update(id: string, input: OrganizerEventPatch) {
      return change(id, (row, now) => updateEvent(row, input, now));
    },
    publishPerformances(concertId: string, performanceIds: string[]) {
      return db.transaction(async (tx) => {
        const [concert] = await tx
          .select()
          .from(concertEvents)
          .where(eq(concertEvents.id, concertId))
          .for("update");
        if (!concert) return missingEvent;
        const ids = Array.from(new Set(performanceIds));
        const selection = and(eq(events.concertId, concertId), inArray(events.id, ids));
        const count = await tx.$count(events, selection);
        if (count !== ids.length) return missingEvent;
        if (!hasEventCopy(concert.title, concert.description))
          return conflict("EVENT_COPY_REQUIRED");
        const now = clock();
        await tx
          .update(concertEvents)
          .set({ firstPublishedAt: concert.firstPublishedAt ?? now })
          .where(eq(concertEvents.id, concertId));
        await tx
          .update(events)
          .set({
            status: "published",
            firstPublishedAt: sql`coalesce(${events.firstPublishedAt}, ${now.toISOString()}::timestamptz)`,
          })
          .where(selection);
        const rows = await tx
          .select(organizerSelection)
          .from(events)
          .innerJoin(concertEvents, performanceConcertJoin)
          .where(selection)
          .orderBy(events.startsAt, events.id);
        return {
          performances: rows.map((row) =>
            toOrganizerEvent({ ...row, event: withConcert(row) }, now),
          ),
        };
      });
    },
    transition(id: string, action: EventAction) {
      return change(id, (row, now) => transitionEvent(row, action, now));
    },
  };
}
