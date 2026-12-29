import { MailError } from "@chalmers-choir/mail";
import { expect, test } from "bun:test";
import { createCheckRunner, runChecks } from "@chalmers-choir/maintenance/checks";
import { createFeatureChecks, protectMailVerification } from "~/feature-checks";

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

test("failed SMTP checks respect the existing retry interval and preserve observation time", async () => {
  let now = Date.parse("2026-12-29T00:00:00Z");
  let attempts = 0;
  const mail = protectMailVerification(
    async () => {
      attempts++;
      if (attempts < 2) throw new MailError("authentication");
    },
    { now: () => now, monotonic: () => now },
  );
  const checks = createFeatureChecks({ database: async () => {}, verifyMail: mail.verify });
  const runner = createCheckRunner(
    checks.filter((check) => check.feature === "email"),
    {
      now: () => now,
      monotonicNow: () => now,
    },
  );
  const observe = async () => mail.preserveFailureObservation(await runner());
  const first = (await observe())[0];
  expect(first).toMatchObject({
    state: "failed",
    reason: "error",
    checkedAt: new Date(now).toISOString(),
  });
  now += 30_000;
  expect((await observe())[0]).toMatchObject({ state: "failed", checkedAt: first?.checkedAt });
  expect(attempts).toBe(1);
  now += 270_000;
  const recovered = (await observe())[0];
  expect(recovered).toMatchObject({ state: "ok", checkedAt: new Date(now).toISOString() });
  expect(attempts).toBe(2);
  now += 30_000;
  expect((await observe())[0]).toEqual(recovered);
  expect(attempts).toBe(2);
});

test("timed-out SMTP checks also retain the retry cooldown", async () => {
  let now = Date.parse("2026-12-29T00:00:00Z");
  let attempts = 0;
  const work = Promise.withResolvers<void>();
  const mail = protectMailVerification(
    async () => {
      attempts++;
      await work.promise;
    },
    { now: () => now, monotonic: () => now },
  );
  const checks = createFeatureChecks({ database: async () => {}, verifyMail: mail.verify });
  const email = checks.find((check) => check.feature === "email")!;
  const runner = createCheckRunner([{ ...email, timeoutMs: 5 }], {
    now: () => now,
    monotonicNow: () => now,
  });
  const observe = async () => mail.preserveFailureObservation(await runner());
  const first = (await observe())[0];
  expect(first).toMatchObject({
    state: "failed",
    reason: "timeout",
    checkedAt: new Date(now).toISOString(),
  });
  work.resolve();
  await Bun.sleep(1);
  now += 30_000;
  expect((await observe())[0]).toMatchObject({
    state: "failed",
    reason: "timeout",
    checkedAt: first?.checkedAt,
  });
  expect(attempts).toBe(1);
});
