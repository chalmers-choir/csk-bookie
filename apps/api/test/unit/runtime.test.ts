import { expect, test } from "bun:test";
import { createRuntime } from "~/runtime";

const deployed = {
  NODE_ENV: "production",
  ENVIRONMENT: "staging",
  APP_ORIGIN: "https://staging-bookie.chalmerssangkor.se",
  APP_VERSION: "0.5.0",
};

test.each([
  [{ NODE_ENV: undefined }, "NODE_ENV"],
  [{ ENVIRONMENT: undefined }, "ENVIRONMENT"],
  [{ ENVIRONMENT: "preview" }, "ENVIRONMENT"],
  [{ APP_ORIGIN: undefined }, "APP_ORIGIN"],
  [{ APP_ORIGIN: "https://bookie.chalmerssangkor.se" }, "APP_ORIGIN"],
  [{ APP_ORIGIN: "https://staging-bookie.chalmerssangkor.se/" }, "APP_ORIGIN"],
  [{ APP_ORIGIN: "https://staging-portal.chalmerssangkor.se" }, "APP_ORIGIN"],
  [{ APP_ORIGIN: "http://127.0.0.1" }, "APP_ORIGIN"],
  [{ APP_VERSION: undefined }, "APP_VERSION"],
  [{ PORT: "0" }, "PORT"],
  [{ PORT: "65536" }, "PORT"],
  [{ PORT: "3e3" }, "PORT"],
] as const)("validates runtime settings before requiring a database (%p)", (overrides, error) => {
  expect(() => createRuntime({ ...deployed, ...overrides })).toThrow(error);
});

test("an image cannot opt into local mode merely because the deployment tier is development", () => {
  expect(() =>
    createRuntime({
      ...deployed,
      ENVIRONMENT: "development",
      APP_ORIGIN: "http://127.0.0.1",
      BOOKIE_LOCAL_STAFF_SIGN_IN: "true",
    }),
  ).toThrow("APP_ORIGIN");
});
