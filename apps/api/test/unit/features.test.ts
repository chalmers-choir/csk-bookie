import { expect, test } from "bun:test";
import { featureReport } from "~/features-report";
import { readTicketMailConfig } from "~/features/ticket-delivery/config";
import { readMollieConfig } from "~/features/payments/mollie";

test("disabled integrations explain dependencies without printing settings", () => {
  const env = {
    CHOIR_WEBSITE_URL: "https://site.example",
    EMAIL_MODE: "smtp",
    SMTP_PASSWORD: "private",
    MOLLIE_TEST_API_KEY: "test_private",
  };
  const report = featureReport(env, true, false).join("\n");
  expect(report).toContain("needs Hub sign-in");
  expect(report).toContain("SMTP_USERNAME");
  expect(report).toContain("MOLLIE_RETURN_ORIGIN");
  expect(report).not.toContain("private");
  expect(readMollieConfig(env)).toBeUndefined();
  expect(() => readTicketMailConfig({ SMTP_PORT: "abc" })).toThrow("SMTP_PORT");
});

test("event image status reflects the configured storage client", () => {
  expect(featureReport({}, true, true)).toContain("✓ Event images");
  expect(featureReport({ S3_ENDPOINT: "unused" }, true, false)).toContain(
    "✗ Event images missing Garage settings",
  );
});
