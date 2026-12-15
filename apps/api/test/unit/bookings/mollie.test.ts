import { test, expect } from "bun:test";
import { readMollieConfig } from "~/features/bookings/mollie";
test("live checkout is separate from demos and requires secure origins", () => {
  const env = {
    MOLLIE_RETURN_ORIGIN: "https://tickets.example",
    MOLLIE_WEBHOOK_ORIGIN: "https://api.example",
    MOLLIE_TEST_API_KEY: "test_demo",
  };
  expect(readMollieConfig(env)?.liveKey).toBeUndefined();
  const live = { ...env, MOLLIE_LIVE_API_KEY: "live_example" };
  expect(readMollieConfig(live)?.liveKey).toBe("live_example");
  for (const patch of [
    { MOLLIE_RETURN_ORIGIN: "http://staff.example" },
    { MOLLIE_TEST_API_KEY: "live_bad" },
    { MOLLIE_LIVE_API_KEY: "test_bad" },
    { VERCEL_ENV: "preview" },
    { MOLLIE_WEBHOOK_ORIGIN: "http://a.example" },
  ])
    expect(() => readMollieConfig({ ...live, ...patch })).toThrow();
});
