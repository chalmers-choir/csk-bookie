import { z } from "@hono/zod-openapi";

/** The Subchoir codes the Choir website uses, in the order it shows them. */
export const subchoirCodes = ["mk", "dk", "kk"] as const;

export type Subchoir = (typeof subchoirCodes)[number];

export const subchoir = z
  .enum(subchoirCodes)
  .describe("mk is Manskören, dk Damkören and kk Kammarkören")
  .openapi("Subchoir");

/** The performing Subchoirs once each, in the website's order. */
export function orderSubchoirs(codes: readonly Subchoir[]): Subchoir[] {
  return subchoirCodes.filter((code) => codes.includes(code));
}

export const subchoirs = z.array(subchoir).transform(orderSubchoirs);
