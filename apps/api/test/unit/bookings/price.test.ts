import { expect, test } from "bun:test";
import { bookingTotalDue } from "../../../src/features/bookings/price";

test("door payment covers all tickets in the booking", () => {
  expect(bookingTotalDue(12_500, 4)).toBe(50_000);
});

test("free tickets make the whole booking free", () => {
  expect(bookingTotalDue(0, 4)).toBe(0);
});
