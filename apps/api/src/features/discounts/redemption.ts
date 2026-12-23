import { and, eq, sql } from "drizzle-orm";
import type { Database, Transaction } from "~/db/client";
import { bookings } from "~/features/bookings/tables";
import { onlineCheckouts } from "~/features/payments/tables";
import type { PriceClass } from "~/features/events/price-classes";
import { discountCodes, discountPriceClasses } from "./tables";

export const activeDiscountHold = sql`${onlineCheckouts.status} = 'pending'
  and ${onlineCheckouts.expiresAt} > statement_timestamp()`;

export async function lockDiscountCode(tx: Transaction, codeId: string) {
  await tx
    .select({ id: discountCodes.id })
    .from(discountCodes)
    .where(eq(discountCodes.id, codeId))
    .for("update");
}

export async function discountUsage(db: Pick<Database, "execute">, codeId: string) {
  const [row] = await db.execute<{ confirmed: number; held: number; now: string }>(sql`
    select
      (select coalesce(sum(${bookings.discountedQuantity} - ${bookings.releasedDiscountQuantity}), 0)::double precision
        from ${bookings} where ${bookings.discountCodeId} = ${codeId}) as confirmed,
      (select coalesce(sum(${onlineCheckouts.discountedQuantity}), 0)::double precision
        from ${onlineCheckouts} where ${onlineCheckouts.discountCodeId} = ${codeId}
        and ${activeDiscountHold}) as held,
      statement_timestamp() as now
  `);
  if (!row) throw new Error("Missing Discount code usage");
  return { ...row, now: new Date(row.now) };
}

export function discountRemaining(limit: number | null, confirmed: number, held: number) {
  return limit === null ? null : Math.max(0, limit - confirmed - held);
}

export function discountState(
  code: Pick<typeof discountCodes.$inferSelect, "disabledAt" | "expiresAt">,
  now: Date,
): "active" | "expired" | "disabled" {
  if (code.disabledAt) return "disabled";
  if (code.expiresAt && code.expiresAt <= now) return "expired";
  return "active";
}

function discountOfferQuery(db: Pick<Database, "select">, eventId: string, code: string) {
  return db
    .select({ discount: discountCodes, price: discountPriceClasses })
    .from(discountCodes)
    .innerJoin(discountPriceClasses, eq(discountCodes.priceClassId, discountPriceClasses.id))
    .where(and(eq(discountCodes.eventId, eventId), eq(discountCodes.code, code)));
}

export async function readDiscountOffer(
  db: Database | Transaction,
  eventId: string,
  code: string,
  claim: boolean,
) {
  const query = discountOfferQuery(db, eventId, code);
  const [row] = await (claim ? query.for("update", { of: discountCodes }) : query);
  if (!row) return null;
  const usage = await discountUsage(db, row.discount.id);
  if (discountState(row.discount, usage.now) !== "active") return null;

  const { id, name, priceMinor } = row.price;
  const priceClass: PriceClass = { id, name, onlinePriceMinor: priceMinor, doorPriceMinor: null };
  return {
    id: row.discount.id,
    priceClass,
    remaining: discountRemaining(row.discount.ticketLimit, usage.confirmed, usage.held),
  };
}
