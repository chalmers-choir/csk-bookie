import { expect, test } from "bun:test";
import { badgeFor } from "./environment-badge";

test("every environment but production is labelled", () => {
  expect(badgeFor("staging", false)?.text).toBe("STG");
  expect(badgeFor("development", false)?.text).toBe("DEV");
  expect(badgeFor("development", true)?.text).toBe("LOCAL");
  expect(badgeFor("production", false)).toBeNull();
});

test("nothing is labelled until the environment is known", () => {
  expect(badgeFor(undefined, false)).toBeNull();
});
