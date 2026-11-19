/** Calculate an order's total in the booking's snapshotted currency and minor units. */
export function bookingTotalDue(unitPriceMinor: number, ticketCount: number): number {
  return unitPriceMinor * ticketCount;
}
