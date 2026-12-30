import { expect, test } from "bun:test";
import { featureReport } from "~/features-report";
import { readMollieConfig } from "~/features/payments/mollie";

test("disabled integrations explain dependencies without printing settings", () => {
  const env = {
    CHOIR_WEBSITE_URL: "https://site.example",
    MOLLIE_TEST_API_KEY: "test_private",
  };
  const report = featureReport(env, {
    ticketMail: false,
    web: true,
    images: false,
    hub: "✗ Hub sign-in disabled",
    website: false,
  }).join("\n");
  expect(report).toContain("OIDC_ISSUER, API_CLIENT_ID, API_CLIENT_SECRET");
  expect(report).toContain("TICKET_SUPPORT_EMAIL");
  expect(report).toContain("MOLLIE_RETURN_ORIGIN");
  expect(report).not.toContain("private");
  expect(readMollieConfig(env)).toBeUndefined();
});

test("event image status reflects the configured storage client", () => {
  expect(
    featureReport(
      {},
      { ticketMail: false, web: true, images: true, hub: "✓ Hub sign-in", website: true },
    ),
  ).toContain("✓ Event images");
  expect(
    featureReport(
      { S3_ENDPOINT: "unused" },
      {
        ticketMail: false,
        web: true,
        images: false,
        hub: "✗ Hub sign-in disabled",
        website: false,
      },
    ),
  ).toContain("✗ Event images missing Garage settings");
});
