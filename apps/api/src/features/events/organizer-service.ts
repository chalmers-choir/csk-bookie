import { and, asc, DrizzleQueryError, eq, inArray, sql } from "drizzle-orm";
import postgres from "postgres";
import { staffPerformanceAssignments } from "~/auth/tables";
import type { Database, Transaction } from "~/db/client";
import {
  lacksAltText,
  organizerImagePath,
  organizerPosterPath,
  toEventImage,
  toEventPoster,
} from "~/features/event-images/event-image";
import { bookingStateOf } from "./booking-state";
import type {
  EventConflictCode,
  OrganizerEvent,
  OrganizerEventInput,
  OrganizerEventPatch,
  OrganizerPerformance,
  PerformanceAction,
  PerformanceConflictCode,
  PerformanceInput,
  PerformancePatch,
} from "./organizer-contracts";
import {
  type Event,
  type Location,
  locationOverride,
  performanceDirections,
  performanceLocation,
} from "./performance";
import { performanceCommittedAndHeldTicketCount, performanceHasBookings } from "./reservations";
import { formatEventSchedule, parseEventSchedule } from "./schedule";
import { findEventPreview, isShownToGuests } from "./service";
import { orderSubchoirs } from "./subchoirs";
import { events, performances } from "./tables";
import { createWebsiteChangeNotice, differsIn } from "./website-change";

type Connection = Database | Transaction;
type PerformanceRow = typeof performances.$inferSelect;

const invalidRequest = { status: 400, code: "INVALID_REQUEST" } as const;
const missingEvent = { status: 404, code: "EVENT_NOT_FOUND" } as const;
const missingPerformance = { status: 404, code: "PERFORMANCE_NOT_FOUND" } as const;

function conflict<Code extends EventConflictCode | PerformanceConflictCode>(code: Code) {
  return { status: 409, code } as const;
}

const performanceColumns = {
  performance: performances,
  hasBookings: performanceHasBookings,
  reservedTicketCount: performanceCommittedAndHeldTicketCount,
};

interface PerformanceState {
  performance: PerformanceRow;
  hasBookings: boolean;
  reservedTicketCount: number;
}

function toOrganizerPerformance(
  { performance, hasBookings, reservedTicketCount }: PerformanceState,
  event: Event,
  now: Date,
): OrganizerPerformance {
  const override = locationOverride(performance);
  return {
    id: performance.id,
    eventId: performance.eventId,
    locationOverride: override && { ...override, directions: performance.directions },
    ...performanceLocation(performance, event),
    directions: performanceDirections(performance, event),
    startsAt: performance.startsAt.toISOString(),
    timeZone: performance.timeZone,
    bookingOpensAt: performance.bookingOpensAt?.toISOString() ?? null,
    bookingClosesAt: performance.bookingClosesAt?.toISOString() ?? null,
    schedule: formatEventSchedule(performance),
    capacity: performance.capacity,
    status: performance.status,
    bookingsPaused: performance.bookingsPaused,
    bookingState: bookingStateOf(performance, reservedTicketCount, now),
    started: performance.startsAt <= now,
    reservedTicketCount,
    hasBookings,
    hasBeenPublished: performance.firstPublishedAt !== null,
  };
}

function toOrganizerEvent(event: Event, shows: PerformanceState[], now: Date): OrganizerEvent {
  return {
    id: event.id,
    slug: event.slug,
    title: event.title,
    summary: event.summary,
    body: event.body,
    paymentNote: event.paymentNote,
    venue: event.venue,
    address: event.address,
    directions: event.directions,
    image:
      event.image && toEventImage(event.image, (version) => organizerImagePath(event.id, version)),
    poster:
      event.poster &&
      toEventPoster(event.poster, (version) => organizerPosterPath(event.id, version)),
    freeEntry: event.freeEntry,
    priceClasses: event.priceClasses,
    allowOnline: event.allowOnline,
    allowReservations: event.allowReservations,
    currency: event.currency,
    subchoirs: orderSubchoirs(event.subchoirs),
    hasBeenPublished: event.firstPublishedAt !== null,
    publicPath: shows.some(({ performance }) => performance.status === "published")
      ? `/events/${event.slug}`
      : null,
    performances: shows.map((show) => toOrganizerPerformance(show, event, now)),
  };
}

function hasEventCopy({ title, summary, body }: Pick<Event, "title" | "summary" | "body">) {
  return Boolean(title.trim() && summary.trim() && body.trim());
}

/** Store an empty payment note as no note. */
function withPaymentNote<Input extends { paymentNote?: string | null }>(input: Input): Input {
  return input.paymentNote === undefined
    ? input
    : { ...input, paymentNote: input.paymentNote || null };
}

function sameLocation(a: Location | null, b: Location | null) {
  return a?.venue === b?.venue && a?.address === b?.address;
}

/**
 * The directions to store. A client that leaves them out keeps the current ones, unless the
 * Location changed, because they lead to the old one.
 */
function nextDirections(
  requested: string | null | undefined,
  current: string | null,
  locationChanged: boolean,
) {
  if (requested !== undefined) return requested || null;
  return locationChanged ? null : current;
}

function hasEventLocation({ venue, address }: Pick<Event, "venue" | "address">) {
  return Boolean(venue.trim() && address.trim());
}

/** Why the Event can't have a published Performance yet, or null when it can. */
function publishBlocker(event: Event) {
  if (!hasEventCopy(event)) return conflict("EVENT_COPY_REQUIRED");
  if (!hasEventLocation(event)) return conflict("EVENT_LOCATION_REQUIRED");
  if (lacksAltText(event.image)) return conflict("EVENT_IMAGE_ALT_REQUIRED");
  return null;
}

function isSlugInUse(error: unknown) {
  return (
    error instanceof DrizzleQueryError &&
    error.cause instanceof postgres.PostgresError &&
    error.cause.code === "23505" &&
    error.cause.constraint_name === "events_slug_unique"
  );
}

/**
 * Ticket settings that fit the Event's entry: a Free-entry Event has none, and a ticketed Event
 * needs Price classes and a currency. Null when the request contradicts the entry.
 */
function resolveTicketSettings(
  freeEntry: boolean,
  requested: Pick<
    OrganizerEventPatch,
    "priceClasses" | "currency" | "allowReservations" | "allowOnline"
  >,
  current?: Pick<Event, "priceClasses" | "currency" | "allowReservations" | "allowOnline">,
) {
  if (freeEntry) {
    if (
      requested.priceClasses?.length ||
      requested.currency ||
      requested.allowReservations ||
      requested.allowOnline
    ) {
      return null;
    }
    return { priceClasses: [], currency: null, allowReservations: false, allowOnline: false };
  }
  const settings = {
    priceClasses: requested.priceClasses ?? current?.priceClasses ?? [],
    currency: requested.currency === undefined ? (current?.currency ?? null) : requested.currency,
    allowOnline: requested.allowOnline ?? current?.allowOnline ?? false,
    allowReservations: requested.allowReservations ?? current?.allowReservations ?? false,
  };
  if (settings.allowOnline && settings.currency !== "SEK") return null;
  return settings.priceClasses.length && settings.currency ? settings : null;
}

/** A Free-entry Performance has no capacity or booking window; a ticketed one needs a capacity. */
function fitsEntry(
  freeEntry: boolean,
  { capacity, schedule }: PerformancePatch,
  requireCapacity: boolean,
) {
  if (!freeEntry) return !requireCapacity || capacity !== undefined;
  return (
    capacity === undefined && !schedule?.bookingOpensAtLocal && !schedule?.bookingClosesAtLocal
  );
}

function decidePerformanceUpdate(
  { performance, hasBookings, reservedTicketCount }: PerformanceState,
  event: Event,
  patch: PerformancePatch,
  now: Date,
) {
  const { schedule, locationOverride: override, capacity } = patch;
  if (!fitsEntry(event.freeEntry, patch, false)) return invalidRequest;
  const times = schedule && parseEventSchedule(schedule);
  if (times === null) return invalidRequest;

  const startsAtChanged = times && times.startsAt.getTime() !== performance.startsAt.getTime();
  const timeZoneChanged = times && times.timeZone !== performance.timeZone;
  const current = locationOverride(performance);
  const locationChanged = override !== undefined && !sameLocation(override, current);
  const windowChanged =
    times &&
    (times.bookingOpensAt?.getTime() !== performance.bookingOpensAt?.getTime() ||
      times.bookingClosesAt?.getTime() !== performance.bookingClosesAt?.getTime());
  const capacityChanged = capacity !== undefined && capacity !== performance.capacity;

  if (hasBookings && (startsAtChanged || timeZoneChanged || locationChanged)) {
    return conflict("PERFORMANCE_LOCKED");
  }
  if (
    performance.status === "published" &&
    (windowChanged || capacityChanged) &&
    now >= performance.startsAt
  ) {
    return conflict("PERFORMANCE_ALREADY_STARTED");
  }
  if (capacityChanged && capacity !== undefined && capacity < reservedTicketCount) {
    return conflict("PERFORMANCE_CAPACITY_BELOW_RESERVED");
  }
  const location =
    override === undefined
      ? {}
      : {
          venue: override?.venue ?? null,
          address: override?.address ?? null,
          directions:
            override &&
            nextDirections(override.directions, performance.directions, locationChanged),
        };
  return { changes: { ...location, capacity, ...times } };
}

function decideTransition(
  { performance, hasBookings }: PerformanceState,
  event: Event,
  action: PerformanceAction,
  now: Date,
) {
  switch (action) {
    case "publish": {
      const blocker = publishBlocker(event);
      if (blocker) return blocker;
      if (performance.startsAt <= now) return conflict("PERFORMANCE_ALREADY_STARTED");
      return {
        changes: {
          status: "published" as const,
          firstPublishedAt: performance.firstPublishedAt ?? now,
        },
      };
    }
    case "unpublish":
      if (hasBookings) return conflict("PERFORMANCE_HAS_BOOKINGS");
      return { changes: { status: "draft" as const } };
    case "pause":
    case "resume":
      if (event.freeEntry) return conflict("FREE_ENTRY_EVENT");
      if (performance.status !== "published") return conflict("PERFORMANCE_NOT_PUBLISHED");
      return { changes: { bookingsPaused: action === "pause" } };
  }
}

/** The Performance fields the Choir website shows. */
const websitePerformanceFields: (keyof PerformanceRow)[] = [
  "status",
  "startsAt",
  "timeZone",
  "venue",
  "address",
  "directions",
];

/** The Event fields the Choir website shows. */
const websiteEventFields: (keyof Event)[] = [
  "slug",
  "title",
  "summary",
  "body",
  "paymentNote",
  "venue",
  "address",
  "directions",
  "image",
  "poster",
  "subchoirs",
  "freeEntry",
  "currency",
  "priceClasses",
];

/**
 * Organizer reads and writes of Events and Performances. `onWebsiteChange` runs after a write
 * that changes what the Choir website shows has committed.
 */
export function createOrganizerEvents(
  db: Database,
  {
    clock = () => new Date(),
    onWebsiteChange,
  }: { clock?: () => Date; onWebsiteChange?: () => void } = {},
) {
  const noticeWebsiteChange = createWebsiteChangeNotice(onWebsiteChange);

  function readPerformances(connection: Connection, eventIds: string[]) {
    return connection
      .select(performanceColumns)
      .from(performances)
      .where(inArray(performances.eventId, eventIds))
      .orderBy(asc(performances.startsAt), asc(performances.id));
  }

  async function readPerformance(connection: Connection, id: string) {
    const [row] = await connection
      .select(performanceColumns)
      .from(performances)
      .where(eq(performances.id, id));
    return row;
  }

  async function readEvent(connection: Connection, id: string) {
    const [event] = await connection.select().from(events).where(eq(events.id, id));
    if (!event) return null;
    return toOrganizerEvent(event, await readPerformances(connection, [id]), clock());
  }

  async function lockEvent(tx: Transaction, id: string) {
    const [event] = await tx.select().from(events).where(eq(events.id, id)).for("update");
    return event;
  }

  /**
   * Locks the Event, then the Performance, the same order Event-wide publication uses. Bookings
   * lock the Performance row, so a new statement afterwards sees their committed Tickets.
   */
  async function lockPerformanceWithEvent(tx: Transaction, id: string) {
    const [owner] = await tx
      .select({ eventId: performances.eventId })
      .from(performances)
      .where(eq(performances.id, id));
    if (!owner) return null;
    const event = await lockEvent(tx, owner.eventId);
    await tx
      .select({ id: performances.id })
      .from(performances)
      .where(eq(performances.id, id))
      .for("update");
    const state = await readPerformance(tx, id);
    return event && state ? { event, state } : null;
  }

  async function changePerformance(
    id: string,
    decide: (
      state: PerformanceState,
      event: Event,
      now: Date,
    ) =>
      | { changes: Partial<typeof performances.$inferInsert> }
      | typeof invalidRequest
      | { status: 409; code: PerformanceConflictCode },
  ) {
    return noticeWebsiteChange((websiteChanged) =>
      db.transaction(async (tx) => {
        const locked = await lockPerformanceWithEvent(tx, id);
        if (!locked) return missingPerformance;
        const now = clock();
        const decision = decide(locked.state, locked.event, now);
        if ("code" in decision) return decision;
        const changes = Object.fromEntries(
          Object.entries(decision.changes).filter(([, value]) => value !== undefined),
        );
        if (Object.keys(changes).length) {
          await tx.update(performances).set(changes).where(eq(performances.id, id));
        }
        if (changes.status === "published" && !locked.event.firstPublishedAt) {
          await tx
            .update(events)
            .set({ firstPublishedAt: now })
            .where(eq(events.id, locked.event.id));
        }
        const updated = await readPerformance(tx, id);
        if (!updated) return missingPerformance;
        const before = locked.state.performance;
        const after = updated.performance;
        if (
          (before.status === "published" || after.status === "published") &&
          differsIn(before, after, websitePerformanceFields)
        ) {
          websiteChanged();
        }
        return { performance: toOrganizerPerformance(updated, locked.event, now) };
      }),
    );
  }

  return {
    async list() {
      const rows = await db.select().from(events);
      const shows = rows.length
        ? await readPerformances(
            db,
            rows.map(({ id }) => id),
          )
        : [];
      const now = clock();
      const listed = rows.map((event) =>
        toOrganizerEvent(
          event,
          shows.filter(({ performance }) => performance.eventId === event.id),
          now,
        ),
      );
      // Next Performance first. Events without Performances are newest drafts and lead the list.
      const order = (event: OrganizerEvent) =>
        event.performances.find(({ started }) => !started)?.startsAt ??
        (event.performances.length ? `~${event.performances.at(-1)!.startsAt}` : "");
      return listed.sort(
        (a, b) => order(a).localeCompare(order(b)) || a.title.localeCompare(b.title),
      );
    },

    get(id: string) {
      return readEvent(db, id);
    },

    preview(id: string) {
      return findEventPreview(db, id, clock());
    },

    async create({ freeEntry = false, ...input }: OrganizerEventInput) {
      const settings = resolveTicketSettings(freeEntry, input);
      if (!settings) return invalidRequest;
      try {
        const [event] = await db
          .insert(events)
          .values({
            ...withPaymentNote(input),
            directions: input.directions || null,
            ...settings,
            freeEntry,
          })
          .returning();
        if (!event) throw new Error("Event creation did not return a row");
        return { event: toOrganizerEvent(event, [], clock()) };
      } catch (error) {
        if (isSlugInUse(error)) return conflict("EVENT_SLUG_IN_USE");
        throw error;
      }
    },

    async update(id: string, input: OrganizerEventPatch) {
      const patch = withPaymentNote(input);
      try {
        return await noticeWebsiteChange((websiteChanged) =>
          db.transaction(async (tx) => {
            const event = await lockEvent(tx, id);
            if (!event) return missingEvent;
            const {
              freeEntry = event.freeEntry,
              priceClasses,
              currency,
              allowReservations,
            } = patch;
            const switching = freeEntry !== event.freeEntry;
            const settings = resolveTicketSettings(
              freeEntry,
              { priceClasses, currency, allowReservations, allowOnline: patch.allowOnline },
              switching ? undefined : event,
            );
            if (!settings) return invalidRequest;
            if (
              event.firstPublishedAt &&
              ((patch.slug !== undefined && patch.slug !== event.slug) ||
                (!switching && settings.currency !== event.currency))
            ) {
              return conflict("EVENT_SLUG_OR_CURRENCY_LOCKED");
            }
            const next = { ...event, ...patch };
            const directions = nextDirections(
              patch.directions,
              event.directions,
              !sameLocation(next, event),
            );
            if (event.firstPublishedAt && !hasEventCopy(next))
              return conflict("EVENT_COPY_REQUIRED");
            if (event.firstPublishedAt && !hasEventLocation(next)) {
              return conflict("EVENT_LOCATION_REQUIRED");
            }
            if (switching) {
              // Bookings lock their Performance row, so lock every Performance before counting them.
              await tx
                .select({ id: performances.id })
                .from(performances)
                .where(eq(performances.eventId, id))
                .for("update");
              const shows = await readPerformances(tx, [id]);
              if (shows.some(({ hasBookings }) => hasBookings)) {
                return conflict("EVENT_HAS_BOOKINGS");
              }
              await tx
                .update(performances)
                .set(
                  freeEntry
                    ? {
                        capacity: null,
                        bookingOpensAt: null,
                        bookingClosesAt: null,
                        bookingsPaused: false,
                      }
                    : { capacity: 0 },
                )
                .where(eq(performances.eventId, id));
            }
            const changes = Object.fromEntries(
              Object.entries({ ...patch, directions, ...settings, freeEntry }).filter(
                ([, value]) => value !== undefined,
              ),
            );
            const [after] = await tx
              .update(events)
              .set(changes)
              .where(eq(events.id, id))
              .returning();
            if (
              after &&
              differsIn(event, after, websiteEventFields) &&
              (await isShownToGuests(tx, id))
            ) {
              websiteChanged();
            }
            const updated = await readEvent(tx, id);
            return updated ? { event: updated } : missingEvent;
          }),
        );
      } catch (error) {
        if (isSlugInUse(error)) return conflict("EVENT_SLUG_IN_USE");
        throw error;
      }
    },

    async createPerformance(
      eventId: string,
      { schedule, locationOverride: override, capacity }: PerformanceInput,
    ) {
      const times = parseEventSchedule(schedule);
      if (!times) return invalidRequest;
      const [event] = await db.select().from(events).where(eq(events.id, eventId));
      if (!event) return missingEvent;
      if (!fitsEntry(event.freeEntry, { schedule, capacity }, true)) return invalidRequest;
      const [performance] = await db
        .insert(performances)
        .values({
          ...override,
          directions: override?.directions || null,
          capacity,
          ...times,
          eventId,
        })
        .returning();
      if (!performance) throw new Error("Performance creation did not return a row");
      return {
        performance: toOrganizerPerformance(
          { performance, hasBookings: false, reservedTicketCount: 0 },
          event,
          clock(),
        ),
      };
    },

    updatePerformance(id: string, patch: PerformancePatch) {
      return changePerformance(id, (state, event, now) =>
        decidePerformanceUpdate(state, event, patch, now),
      );
    },

    transition(id: string, action: PerformanceAction) {
      return changePerformance(id, (state, event, now) =>
        decideTransition(state, event, action, now),
      );
    },

    deletePerformance(id: string) {
      return db.transaction(async (tx) => {
        const locked = await lockPerformanceWithEvent(tx, id);
        if (!locked) return missingPerformance;
        // Bookings, checkouts and check-ins need a published Performance, so a Performance that
        // was never published has nothing that refers to it except volunteer assignments.
        if (locked.state.performance.firstPublishedAt) return conflict("PERFORMANCE_PUBLISHED");
        await tx
          .delete(staffPerformanceAssignments)
          .where(eq(staffPerformanceAssignments.performanceId, id));
        await tx.delete(performances).where(eq(performances.id, id));
        return { deleted: true } as const;
      });
    },

    publishPerformances(eventId: string, performanceIds: string[]) {
      return noticeWebsiteChange((websiteChanged) =>
        db.transaction(async (tx) => {
          const event = await lockEvent(tx, eventId);
          if (!event) return missingEvent;
          const ids = Array.from(new Set(performanceIds));
          const selection = and(eq(performances.eventId, eventId), inArray(performances.id, ids));
          const selected = await tx
            .select({ startsAt: performances.startsAt, status: performances.status })
            .from(performances)
            .where(selection)
            .for("update");
          if (selected.length !== ids.length) return missingPerformance;
          const blocker = publishBlocker(event);
          if (blocker) return blocker;
          const now = clock();
          if (selected.some(({ startsAt }) => startsAt <= now)) {
            return conflict("PERFORMANCE_ALREADY_STARTED");
          }
          await tx
            .update(events)
            .set({ firstPublishedAt: event.firstPublishedAt ?? now })
            .where(eq(events.id, eventId));
          await tx
            .update(performances)
            .set({
              status: "published",
              firstPublishedAt: sql`coalesce(${performances.firstPublishedAt}, ${now.toISOString()}::timestamptz)`,
            })
            .where(selection);
          if (selected.some(({ status }) => status !== "published")) websiteChanged();
          const updated = await readEvent(tx, eventId);
          return updated ? { event: updated } : missingEvent;
        }),
      );
    },
  };
}

export type OrganizerEvents = ReturnType<typeof createOrganizerEvents>;
export type PerformanceChange = Awaited<ReturnType<OrganizerEvents["transition"]>>;
