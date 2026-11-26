import { expect, test } from "bun:test";
import { hasBookieOrganizerRole } from "~/auth/bookie-roles";

const claim = "https://chalmerssangkor.se/claims/bookie-roles";

test("grants Organizer access when bookie-roles contains organizer", () => {
  expect(hasBookieOrganizerRole({ [claim]: ["organizer"] })).toBe(true);
  expect(hasBookieOrganizerRole({ [claim]: ["organizer", "other"] })).toBe(true);
});

test("denies when bookie-roles is missing, empty or has no organizer role", () => {
  expect(hasBookieOrganizerRole({})).toBe(false);
  expect(hasBookieOrganizerRole({ [claim]: [] })).toBe(false);
  expect(hasBookieOrganizerRole({ [claim]: ["other"] })).toBe(false);
});

test("denies a bookie-roles value that is not an array of strings", () => {
  expect(hasBookieOrganizerRole({ [claim]: "organizer" })).toBe(false);
  expect(hasBookieOrganizerRole({ [claim]: { organizer: true } })).toBe(false);
  expect(hasBookieOrganizerRole({ [claim]: null })).toBe(false);
  expect(hasBookieOrganizerRole({ [claim]: ["organizer", 1] })).toBe(false);
  expect(hasBookieOrganizerRole({ [claim]: [["organizer"]] })).toBe(false);
});

test("ignores the retired boolean bookie-organizer claim", () => {
  expect(
    hasBookieOrganizerRole({ "https://chalmerssangkor.se/claims/bookie-organizer": true }),
  ).toBe(false);
});
