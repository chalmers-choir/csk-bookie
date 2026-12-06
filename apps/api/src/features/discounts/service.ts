import { and, eq, sql } from "drizzle-orm";
import type { z } from "@hono/zod-openapi";
import type { Database, Transaction } from "~/db/client";
import { bookings, onlineCheckouts } from "~/features/bookings/tables";
import { getEventBookingWindow } from "~/features/events/booking-state";
import { formatLocalDateTime, parseLocalDateTime } from "~/features/events/schedule";
import { concertEvents, events } from "~/features/events/tables";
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
const missingDiscount = { status: 404, code: "DISCOUNT_NOT_FOUND" } as const;
const invalid = { status: 400, code: "INVALID_REQUEST" } as const;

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

async function lockConcert(tx: Transaction, concertId: string) {
  const [concert] = await tx
    .select({ id: concertEvents.id })
    .from(concertEvents)
    .where(eq(concertEvents.id, concertId))
    .for("update");
  return concert;
}

export function createDiscounts(db: Database) {
  return {
    async lookUp(slug: string, code: string) {
      const [performance] = await db
        .select()
        .from(events)
        .where(and(eq(events.slug, slug), eq(events.status, "published")));
      if (!performance) return missingEvent;

      const unavailable = { status: 409, code: "DISCOUNT_UNAVAILABLE", remaining: 0 } as const;
      if (getEventBookingWindow(performance, new Date()).state !== "open") return unavailable;
      const offer = await readDiscountOffer(db, performance.concertId, code, false);
      if (!offer || offer.remaining === 0) return unavailable;
      return {
        status: 200,
        offer: { priceClass: offer.priceClass, remaining: offer.remaining },
      } as const;
    },

    async list(concertId: string) {
      const [concert] = await db
        .select({ currency: concertEvents.currency })
        .from(concertEvents)
        .where(eq(concertEvents.id, concertId));
      if (!concert) return null;

      const [priceClasses, codes, performances, usage] = await Promise.all([
        db
          .select(priceClassSelection)
          .from(discountPriceClasses)
          .where(eq(discountPriceClasses.concertId, concertId))
          .orderBy(discountPriceClasses.name, discountPriceClasses.id),
        db
          .select()
          .from(discountCodes)
          .where(eq(discountCodes.concertId, concertId))
          .orderBy(discountCodes.code),
        db
          .select({
            performanceId: events.id,
            startsAt: events.startsAt,
            timeZone: events.timeZone,
            venue: events.venue,
          })
          .from(events)
          .where(eq(events.concertId, concertId))
          .orderBy(events.startsAt, events.id),
        db.execute<{
          codeId: string;
          performanceId: string;
          quantity: number;
          bookingId: string | null;
          reference: string | null;
        }>(sql`
          select ${bookings.discountCodeId} as "codeId", ${bookings.eventId} as "performanceId",
            ${bookings.discountedQuantity} as quantity, ${bookings.id} as "bookingId", ${bookings.reference} as reference
          from ${bookings}
          join ${discountCodes} on ${discountCodes.id} = ${bookings.discountCodeId}
          where ${discountCodes.concertId} = ${concertId}
          union all
          select ${onlineCheckouts.discountCodeId}, ${onlineCheckouts.eventId},
            sum(${onlineCheckouts.discountedQuantity})::int, null, null
          from ${onlineCheckouts}
          join ${discountCodes} on ${discountCodes.id} = ${onlineCheckouts.discountCodeId}
          where ${discountCodes.concertId} = ${concertId} and ${activeDiscountHold}
          group by ${onlineCheckouts.discountCodeId}, ${onlineCheckouts.eventId}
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
        currency: concert.currency,
        priceClasses,
        codes: codes.map((code) => {
          const codeUsage = usageByCode.get(code.id) ?? [];
          const breakdown = performances.map(({ startsAt, ...performance }) => {
            const rows = codeUsage.filter((row) => row.performanceId === performance.performanceId);
            const bookings = rows.flatMap((row) =>
              row.bookingId && row.reference
                ? [{ id: row.bookingId, reference: row.reference, quantity: row.quantity }]
                : [],
            );
            return {
              ...performance,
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

    async createPriceClass(concertId: string, values: z.infer<typeof discountPriceClassInput>) {
      if (!(await db.$count(concertEvents, eq(concertEvents.id, concertId)))) return missingEvent;
      const [price] = await db
        .insert(discountPriceClasses)
        .values({ concertId, ...values })
        .returning(priceClassSelection);
      if (!price) throw new Error("Price class creation did not return a row");
      return { status: 201, price } as const;
    },

    async updatePriceClass(
      concertId: string,
      id: string,
      values: z.infer<typeof discountPriceClassInput>,
    ) {
      return db.transaction(async (tx) => {
        if (!(await lockConcert(tx, concertId))) return missingEvent;
        if (
          await tx.$count(
            discountCodes,
            and(eq(discountCodes.concertId, concertId), eq(discountCodes.priceClassId, id)),
          )
        ) {
          return { status: 409, code: "DISCOUNT_PRICE_CLASS_IN_USE" } as const;
        }
        const [price] = await tx
          .update(discountPriceClasses)
          .set(values)
          .where(
            and(eq(discountPriceClasses.concertId, concertId), eq(discountPriceClasses.id, id)),
          )
          .returning(priceClassSelection);
        return price ? ({ status: 200, price } as const) : missingDiscount;
      });
    },

    async createCode(
      concertId: string,
      { expiresAtLocal, ...values }: z.infer<typeof discountCodeInput>,
    ) {
      const expiresAt = parseDeadline(expiresAtLocal);
      if (expiresAt && "invalid" in expiresAt) return invalid;
      return db.transaction(async (tx) => {
        if (!(await lockConcert(tx, concertId))) return missingEvent;
        if (
          !(await tx.$count(
            discountPriceClasses,
            and(
              eq(discountPriceClasses.concertId, concertId),
              eq(discountPriceClasses.id, values.priceClassId),
            ),
          ))
        )
          return missingDiscount;
        const [code] = await tx
          .insert(discountCodes)
          .values({ ...values, expiresAt, concertId })
          .onConflictDoNothing({ target: [discountCodes.concertId, discountCodes.code] })
          .returning({ id: discountCodes.id });
        return code
          ? ({ status: 201, id: code.id } as const)
          : ({ status: 409, code: "DISCOUNT_CODE_IN_USE" } as const);
      });
    },

    async updateCode(
      concertId: string,
      id: string,
      { expiresAtLocal, disabled, ...values }: z.infer<typeof discountCodePatch>,
    ) {
      const expiresAt = parseDeadline(expiresAtLocal);
      if (expiresAt && "invalid" in expiresAt) return invalid;
      return db.transaction(async (tx) => {
        const scope = and(eq(discountCodes.concertId, concertId), eq(discountCodes.id, id));
        const [code] = await tx.select().from(discountCodes).where(scope).for("update");
        if (!code) return missingDiscount;
        if (values.ticketLimit != null) {
          const { confirmed, held } = await discountUsage(tx, id);
          if (values.ticketLimit < confirmed + held)
            return { status: 409, code: "DISCOUNT_LIMIT_BELOW_USED" } as const;
        }
        await tx
          .update(discountCodes)
          .set({
            ...values,
            expiresAt,
            disabledAt: disabled && !code.disabledAt ? sql`statement_timestamp()` : code.disabledAt,
          })
          .where(scope);
        return { status: 200, id } as const;
      });
    },
  };
}
