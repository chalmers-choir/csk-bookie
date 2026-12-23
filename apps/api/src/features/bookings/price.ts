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

/** What each Ticket cost, indexed by Ticket number - 1. Tickets are numbered in line order. */
export function ticketUnitPrices(lines: readonly BookingLine[]): number[] {
  return lines.flatMap((line) => Array.from({ length: line.quantity }, () => line.unitPriceMinor));
}

/** The line each Ticket belongs to, indexed by Ticket number - 1. */
export function ticketLineClassIds(lines: readonly BookingLine[]): string[] {
  return lines.flatMap((line) => Array.from({ length: line.quantity }, () => line.classId));
}

/** What the guest still owes: the void Tickets of an unpaid Booking are no longer due. */
export function bookingAmountDue(lines: readonly BookingLine[], voidNumbers: readonly number[]) {
  const prices = ticketUnitPrices(lines);
  return voidNumbers.reduce(
    (due, number) => due - (prices[number - 1] ?? 0),
    bookingTotalDue(lines),
  );
}
