import { z } from "@hono/zod-openapi";

export const bookingLine = z
  .strictObject({
    classId: z.uuid(),
    name: z.string(),
    quantity: z.number().int().min(1).max(10),
    unitPriceMinor: z.number().int().nonnegative(),
  })
  .openapi("BookingLine");

export type BookingLine = z.infer<typeof bookingLine>;

export function bookingTotalDue(lines: readonly BookingLine[]): number {
  return lines.reduce((total, line) => total + line.unitPriceMinor * line.quantity, 0);
}

export function bookingTicketCount(lines: readonly BookingLine[]): number {
  return lines.reduce((total, line) => total + line.quantity, 0);
}
