import { MailError } from "@chalmers-choir/mail";
import { expect, test } from "bun:test";
import { runChecks } from "@chalmers-choir/maintenance/checks";
import { createFeatureChecks } from "~/feature-checks";

test("features without settings are turned off", async () => {
  expect(await runChecks(createFeatureChecks({ database: async () => {} }))).toEqual([
    { feature: "database", state: "ok", durationMs: expect.any(Number) },
    ...["public-address", "hub-sign-in", "email", "payments", "website"].map((feature) => ({
      feature,
      state: "off" as const,
    })),
  ]);
});

test("the email check reports the shared verification failure safely", async () => {
  const checks = createFeatureChecks({
    database: async () => {},
    verifyMail: async () => {
      throw new MailError("authentication");
    },
  });
  expect(await runChecks(checks.filter((check) => check.feature === "email"))).toEqual([
    { feature: "email", state: "failed", durationMs: expect.any(Number), reason: "authentication" },
  ]);
});
