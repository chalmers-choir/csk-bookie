import { z } from "@hono/zod-openapi";

/** An ISO 4217 currency code, such as SEK. */
export const currencyCode = z.string().regex(/^[A-Z]{3}$/);

const minorAmount = z.number().int().nonnegative().max(2_147_483_647);

export const priceClass = z
  .strictObject({
    id: z.uuid(),
    name: z.string().trim().min(1).max(80),
    onlinePriceMinor: minorAmount,
    doorPriceMinor: minorAmount.nullable(),
  })
  .openapi("PriceClass");

export const priceClasses = z
  .array(priceClass)
  .refine(
    (classes) =>
      new Set(classes.map(({ id }) => id)).size === classes.length &&
      classes.every(
        ({ onlinePriceMinor, doorPriceMinor }) =>
          doorPriceMinor === null || doorPriceMinor > onlinePriceMinor,
      ),
  );

export type PriceClass = z.infer<typeof priceClass>;
