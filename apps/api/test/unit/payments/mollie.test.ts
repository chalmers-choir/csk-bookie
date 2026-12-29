import { test, expect } from "bun:test";
import { readMollieConfig } from "~/features/payments/mollie";
test("live checkout is separate from demos and requires secure origins", () => {
  const env = {
    MOLLIE_RETURN_ORIGIN: "https://tickets.example",
    MOLLIE_WEBHOOK_ORIGIN: "https://api.example",
    MOLLIE_TEST_API_KEY: "test_demo",
  };
  expect(readMollieConfig(env)?.liveKey).toBeUndefined();
  const live = {
    ...env,
    ENVIRONMENT: "production",
    NODE_ENV: "production",
    MOLLIE_LIVE_API_KEY: "live_example",
  };
  expect(readMollieConfig(live)?.liveKey).toBe("live_example");
  for (const patch of [
    { MOLLIE_RETURN_ORIGIN: "http://staff.example" },
    { MOLLIE_TEST_API_KEY: "live_bad" },
    { MOLLIE_LIVE_API_KEY: "test_bad" },
    { MOLLIE_WEBHOOK_ORIGIN: "http://a.example" },
  ])
    expect(() => readMollieConfig({ ...live, ...patch })).toThrow();
});

test("only the production deployment may configure a live key", () => {
  const secureOrigins = {
    MOLLIE_RETURN_ORIGIN: "https://tickets.example",
    MOLLIE_WEBHOOK_ORIGIN: "https://api.example",
  };
  // Shared DEV and staging also run production builds; NODE_ENV alone is not a guard.
  for (const ENVIRONMENT of [
    "development",
    "staging",
    "test",
    "preview",
    "unknown",
    "",
    undefined,
  ]) {
    const env = {
      ...secureOrigins,
      NODE_ENV: "production",
      ENVIRONMENT,
      MOLLIE_TEST_API_KEY: "test_demo",
    };
    expect(() => readMollieConfig({ ...env, MOLLIE_LIVE_API_KEY: "live_fixture" })).toThrow(
      "MOLLIE_LIVE_API_KEY is only allowed",
    );
    expect(readMollieConfig(env)).toMatchObject({ testKey: "test_demo", liveKey: undefined });
  }
  for (const NODE_ENV of ["development", "test", "", undefined]) {
    expect(() =>
      readMollieConfig({
        ...secureOrigins,
        ENVIRONMENT: "production",
        NODE_ENV,
        MOLLIE_LIVE_API_KEY: "live_fixture",
      }),
    ).toThrow("MOLLIE_LIVE_API_KEY is only allowed");
  }
});
