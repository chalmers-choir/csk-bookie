import { and, eq, sql } from "drizzle-orm";
import type { z } from "@hono/zod-openapi";
import type { Database, Transaction } from "~/db/client";
import { bookings } from "~/features/bookings/tables";
import { onlineCheckouts } from "~/features/payments/tables";
import { getBookingWindow } from "~/features/events/booking-state";
import {
  eventLocationColumns,
  performanceLocation,
  performanceLocationColumns,
} from "~/features/events/performance";
import { formatLocalDateTime, parseLocalDateTime } from "~/features/events/schedule";
import { events, performances } from "~/features/events/tables";
import type { discountCodeInput, discountCodePatch, discountPriceClassInput } from "./contracts";
import {
  activeDiscountHold,
  discountRemaining,
  discountState,
  discountUsage,
  readDiscountOffer,
} from "./redemption";
import { discountCodes, discountPriceClasses } from "./tables";

const stockholm = "Europe/Stockholm";
const missingEvent = { status: 404, code: "EVENT_NOT_FOUND" } as const;
const missingPerformance = { status: 404, code: "PERFORMANCE_NOT_FOUND" } as const;
const missingDiscount = { status: 404, code: "DISCOUNT_NOT_FOUND" } as const;
const invalid = { status: 400, code: "INVALID_REQUEST" } as const;
const freeEntry = { status: 409, code: "FREE_ENTRY_EVENT" } as const;

function parseDeadline(value: string | null | undefined) {
  if (value == null) return value;
  try {
    return parseLocalDateTime(value, stockholm);
  } catch (error) {
    if (error instanceof RangeError) return { invalid: true } as const;
    throw error;
  }
}

const priceClassSelection = {
  id: discountPriceClasses.id,
  name: discountPriceClasses.name,
  priceMinor: discountPriceClasses.priceMinor,
};

async function lockEvent(tx: Transaction, eventId: string) {
  const [event] = await tx
    .select({ id: events.id, freeEntry: events.freeEntry })
    .from(events)
    .where(eq(events.id, eventId))
    .for("update");
  return event;
}

export function createDiscounts(db: Database) {
  return {
    async lookUp(performanceId: string, code: string) {
      const [row] = await db
        .select({ performance: performances, freeEntry: events.freeEntry })
        .from(performances)
        .innerJoin(events, eq(events.id, performances.eventId))
        .where(and(eq(performances.id, performanceId), eq(performances.status, "published")));
      if (!row) return missingPerformance;
      if (row.freeEntry) return freeEntry;
      const { performance } = row;

      const unavailable = { status: 409, code: "DISCOUNT_UNAVAILABLE", remaining: 0 } as const;
      if (getBookingWindow(performance, new Date()).state !== "open") return unavailable;
      const offer = await readDiscountOffer(db, performance.eventId, code, false);
      if (!offer || offer.remaining === 0) return unavailable;
      return {
        status: 200 as const,
        offer: { priceClass: offer.priceClass, remaining: offer.remaining },
      } as const;
    },

    async list(eventId: string) {
      const [event] = await db
        .select({ freeEntry: events.freeEntry, currency: events.currency, ...eventLocationColumns })
        .from(events)
        .where(eq(events.id, eventId));
      if (!event) return missingEvent;
      // A ticketed Event always has a currency; the null check narrows its type.
      if (event.freeEntry || event.currency === null) return freeEntry;
      const { currency } = event;

      const [priceClasses, codes, shows, usage] = await Promise.all([
        db
          .select(priceClassSelection)
          .from(discountPriceClasses)
          .where(eq(discountPriceClasses.eventId, eventId))
          .orderBy(discountPriceClasses.name, discountPriceClasses.id),
        db
          .select()
          .from(discountCodes)
          .where(eq(discountCodes.eventId, eventId))
          .orderBy(discountCodes.code),
        db
          .select({
            performanceId: performances.id,
            startsAt: performances.startsAt,
            timeZone: performances.timeZone,
            location: performanceLocationColumns,
          })
          .from(performances)
          .where(eq(performances.eventId, eventId))
          .orderBy(performances.startsAt, performances.id),
        db.execute<{
          codeId: string;
          performanceId: string;
          quantity: number;
          bookingId: string | null;
          reference: string | null;
        }>(sql`
          select ${bookings.discountCodeId} as "codeId", ${bookings.performanceId} as "performanceId",
            ${bookings.discountedQuantity} - ${bookings.releasedDiscountQuantity} as quantity, ${bookings.id} as "bookingId", ${bookings.reference} as reference
          from ${bookings}
          join ${discountCodes} on ${discountCodes.id} = ${bookings.discountCodeId}
          where ${discountCodes.eventId} = ${eventId}
            and ${bookings.discountedQuantity} > ${bookings.releasedDiscountQuantity}
          union all
          select ${onlineCheckouts.discountCodeId}, ${onlineCheckouts.performanceId},
            sum(${onlineCheckouts.discountedQuantity})::int, null, null
          from ${onlineCheckouts}
          join ${discountCodes} on ${discountCodes.id} = ${onlineCheckouts.discountCodeId}
          where ${discountCodes.eventId} = ${eventId} and ${activeDiscountHold}
          group by ${onlineCheckouts.discountCodeId}, ${onlineCheckouts.performanceId}
          order by reference nulls last
        `),
      ]);

      const usageByCode = new Map<string, Array<(typeof usage)[number]>>();
      for (const row of usage) {
        const previous = usageByCode.get(row.codeId);
        if (previous) previous.push(row);
        else usageByCode.set(row.codeId, [row]);
      }
      const now = new Date();
      return {
        status: 200 as const,
        currency,
        priceClasses,
        codes: codes.map((code) => {
          const codeUsage = usageByCode.get(code.id) ?? [];
          const breakdown = shows.map(({ startsAt, location, ...performance }) => {
            const rows = codeUsage.filter((row) => row.performanceId === performance.performanceId);
            const bookings = rows.flatMap((row) =>
              row.bookingId && row.reference
                ? [{ id: row.bookingId, reference: row.reference, quantity: row.quantity }]
                : [],
            );
            return {
              ...performance,
              ...performanceLocation(location, event),
              startsAt: startsAt.toISOString(),
              confirmed: bookings.reduce((count, booking) => count + booking.quantity, 0),
              held: rows.find((row) => row.bookingId === null)?.quantity ?? 0,
              bookings,
            };
          });
          const confirmed = breakdown.reduce((count, show) => count + show.confirmed, 0);
          const held = breakdown.reduce((count, show) => count + show.held, 0);
          return {
            id: code.id,
            code: code.code,
            priceClassId: code.priceClassId,
            note: code.note,
            ticketLimit: code.ticketLimit,
            expiresAtLocal: code.expiresAt && formatLocalDateTime(code.expiresAt, stockholm),
            state: discountState(code, now),
            confirmed,
            held,
            remaining: discountRemaining(code.ticketLimit, confirmed, held),
            performances: breakdown,
          };
        }),
      };
    },

    async createPriceClass(eventId: string, values: z.infer<typeof discountPriceClassInput>) {
      return db.transaction(async (tx) => {
        const event = await lockEvent(tx, eventId);
        if (!event) return missingEvent;
        if (event.freeEntry) return freeEntry;
        const [price] = await tx
          .insert(discountPriceClasses)
          .values({ eventId, ...values })
          .returning(priceClassSelection);
        if (!price) throw new Error("Price class creation did not return a row");
        return { status: 201, price } as const;
      });
    },

    async updatePriceClass(
      eventId: string,
      id: string,
      values: z.infer<typeof discountPriceClassInput>,
    ) {
      return db.transaction(async (tx) => {
        const event = await lockEvent(tx, eventId);
        if (!event) return missingEvent;
        if (event.freeEntry) return freeEntry;
        if (
          await tx.$count(
            discountCodes,
            and(eq(discountCodes.eventId, eventId), eq(discountCodes.priceClassId, id)),
          )
        ) {
          return { status: 409, code: "DISCOUNT_PRICE_CLASS_IN_USE" } as const;
        }
        const [price] = await tx
          .update(discountPriceClasses)
          .set(values)
          .where(and(eq(discountPriceClasses.eventId, eventId), eq(discountPriceClasses.id, id)))
          .returning(priceClassSelection);
        return price ? ({ status: 200, price } as const) : missingDiscount;
      });
    },

    async createCode(
      eventId: string,
      { expiresAtLocal, ...values }: z.infer<typeof discountCodeInput>,
    ) {
      const expiresAt = parseDeadline(expiresAtLocal);
      if (expiresAt && "invalid" in expiresAt) return invalid;
      return db.transaction(async (tx) => {
        const event = await lockEvent(tx, eventId);
        if (!event) return missingEvent;
        if (event.freeEntry) return freeEntry;
        if (
          !(await tx.$count(
            discountPriceClasses,
            and(
              eq(discountPriceClasses.eventId, eventId),
              eq(discountPriceClasses.id, values.priceClassId),
            ),
          ))
        )
          return missingDiscount;
        const [code] = await tx
          .insert(discountCodes)
          .values({ ...values, expiresAt, eventId })
          .onConflictDoNothing({ target: [discountCodes.eventId, discountCodes.code] })
          .returning({ id: discountCodes.id });
        return code
          ? ({ status: 201, id: code.id } as const)
          : ({ status: 409, code: "DISCOUNT_CODE_IN_USE" } as const);
      });
    },

    async updateCode(
      eventId: string,
      id: string,
      { expiresAtLocal, disabled, ...values }: z.infer<typeof discountCodePatch>,
    ) {
      const expiresAt = parseDeadline(expiresAtLocal);
      if (expiresAt && "invalid" in expiresAt) return invalid;
      return db.transaction(async (tx) => {
        const event = await lockEvent(tx, eventId);
        if (!event) return missingEvent;
        if (event.freeEntry) return freeEntry;
        const scope = and(eq(discountCodes.eventId, eventId), eq(discountCodes.id, id));
        const [code] = await tx.select().from(discountCodes).where(scope).for("update");
        if (!code) return missingDiscount;
        if (values.ticketLimit != null) {
          const { confirmed, held } = await discountUsage(tx, id);
          if (values.ticketLimit < confirmed + held)
            return { status: 409, code: "DISCOUNT_LIMIT_BELOW_USED" } as const;
        }
        const disabledAt =
          disabled === true ? (code.disabledAt ?? sql`statement_timestamp()`) : null;
        await tx
          .update(discountCodes)
          .set({
            ...values,
            expiresAt,
            disabledAt: disabled === undefined ? undefined : disabledAt,
          })
          .where(scope);
        return { status: 200, id } as const;
      });
    },
  };
}
