import { MailError } from "@chalmers-choir/mail";
import { expect, test } from "bun:test";
import {
  CheckError,
  checkReuseMs,
  createCheckRunner,
  runChecks,
  smtpCheckPolicy,
} from "@chalmers-choir/maintenance/checks";
import { createFeatureChecks, createFeatureReader } from "~/feature-checks";

test("features without settings are turned off", async () => {
  expect(await runChecks(createFeatureChecks({ database: async () => {} }))).toEqual([
    { feature: "database", state: "ok", durationMs: expect.any(Number) },
    ...["public-address", "hub-sign-in", "email", "payments", "website"].map((feature) => ({
      feature,
      state: "off" as const,
    })),
  ]);
});

test("ordinary and disabled features declare their actual observation reuse", async () => {
  const checks = createFeatureChecks({ database: async () => {} });
  const read = createCheckRunner(checks);
  expect(await read()).toMatchObject([
    { feature: "database", state: "ok", reuseMs: checkReuseMs },
    ...["public-address", "hub-sign-in", "email", "payments", "website"].map((feature) => ({
      feature,
      state: "off",
      reuseMs: 0,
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
  const checks = createFeatureChecks({
    database: async () => {},
    verifyMail: async () => {
      attempts++;
      if (attempts < 2) throw new MailError("authentication");
    },
  });
  const runner = createCheckRunner(
    checks.filter((check) => check.feature === "email"),
    {
      now: () => now,
      monotonicNow: () => now,
    },
  );
  const first = (await runner())[0];
  expect(first).toMatchObject({
    state: "failed",
    reason: "error",
    checkedAt: new Date(now).toISOString(),
    reuseMs: smtpCheckPolicy.failureReuseMs,
  });
  now += 30_000;
  expect((await runner())[0]).toEqual(first);
  expect(attempts).toBe(1);
  now += 270_000;
  const recovered = (await runner())[0];
  expect(recovered).toMatchObject({
    state: "ok",
    checkedAt: new Date(now).toISOString(),
    reuseMs: smtpCheckPolicy.reuseMs,
  });
  expect(attempts).toBe(2);
  now += 30_000;
  expect((await runner())[0]).toEqual(recovered);
  expect(attempts).toBe(2);
});

test("timed-out SMTP checks also retain the retry cooldown", async () => {
  let now = Date.parse("2026-12-29T00:00:00Z");
  let attempts = 0;
  const work = Promise.withResolvers<void>();
  const checks = createFeatureChecks({
    database: async () => {},
    verifyMail: async () => {
      attempts++;
      await work.promise;
    },
  });
  const email = checks.find((check) => check.feature === "email")!;
  const runner = createCheckRunner([{ ...email, timeoutMs: 5 }], {
    now: () => now,
    monotonicNow: () => now,
  });
  const first = (await runner())[0];
  expect(first).toMatchObject({
    state: "failed",
    reason: "timeout",
    checkedAt: new Date(now).toISOString(),
    reuseMs: smtpCheckPolicy.failureReuseMs,
  });
  work.resolve();
  await Bun.sleep(1);
  now += 30_000;
  expect((await runner())[0]).toEqual(first);
  expect(attempts).toBe(1);
});

test("only an observed production website HTTP 4xx reports domain-wait", async () => {
  for (const [production, feature, error, reason] of [
    [true, "website", new CheckError("http_404"), "http_4xx"],
    [true, "website", new CheckError("http_499"), "http_4xx"],
    [false, "website", new CheckError("http_404"), "error"],
    [true, "payments", new CheckError("http_403"), "error"],
    [true, "website", new CheckError("http_503"), "error"],
    [true, "website", new Error("http_404"), "error"],
    [true, "website", new CheckError("timeout"), "timeout"],
  ] as const) {
    const read = createFeatureReader(
      [
        {
          feature,
          run: async () => {
            throw error;
          },
        },
      ],
      { production },
    );
    expect(await read()).toMatchObject([
      { feature, state: "failed", reason, checkedAt: expect.any(String) },
    ]);
  }
});

test("feature checks are on-demand and callers share the same website observation", async () => {
  let websiteCalls = 0;
  const mail = Promise.withResolvers<void>();
  const read = createFeatureReader(
    [
      {
        feature: "website",
        run: async () => {
          websiteCalls++;
          if (websiteCalls === 1) throw new CheckError("http_404");
          throw new CheckError("http_503");
        },
      },
      { feature: "email", run: () => mail.promise },
    ],
    { production: true },
  );
  expect(websiteCalls).toBe(0);
  const first = read();
  await Bun.sleep(1);
  const second = read();
  expect(websiteCalls).toBe(1);
  mail.resolve();
  expect(await first).toEqual(await second);
  expect(await first).toMatchObject([
    { feature: "website", reason: "http_4xx" },
    { feature: "email", state: "ok" },
  ]);
  expect((await read())[0]).toMatchObject({ feature: "website", state: "failed", reason: "error" });
  expect(websiteCalls).toBe(2);
});
