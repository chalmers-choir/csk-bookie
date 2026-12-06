import { expect, test } from "bun:test";
import { bookingTotalDue } from "~/features/bookings/price";

import { ordinaryLine } from "../../support/pricing-fixtures";

test("door payment covers all tickets in the booking", () => {
  expect(bookingTotalDue([ordinaryLine(3), { ...ordinaryLine(1, 7500), name: "Student" }])).toBe(
    45_000,
  );
});

test("free tickets make the whole booking free", () => {
  expect(bookingTotalDue([ordinaryLine(4, 0)])).toBe(0);
});
