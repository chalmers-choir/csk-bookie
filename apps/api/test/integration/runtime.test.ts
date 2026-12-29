import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createRuntime } from "~/runtime";
import { createTestDatabase } from "../support/test-db";

const template = readFileSync(new URL("../../../web/index.html", import.meta.url), "utf8");

test("startup shares validated metadata with health, canonical links and feature checks", async () => {
  const database = await createTestDatabase();
  try {
    for (const [tier, prefix] of [
      ["development", "dev-"],
      ["staging", "staging-"],
      ["production", ""],
    ] as const) {
      const origin = `https://${prefix}bookie.chalmerssangkor.se`;
      const env = {
        NODE_ENV: "production",
        ENVIRONMENT: tier,
        APP_ORIGIN: origin,
        APP_VERSION: "0.5.0",
        DATABASE_URL: database.url,
        BOOKIE_LOCAL_STAFF_SIGN_IN: "true",
        S3_ENDPOINT: `https://${prefix}s3.chalmerssangkor.se`,
        S3_REGION: "garage",
        S3_BUCKET: "csk-bookie",
        S3_ACCESS_KEY_ID: "fixture-key",
        S3_SECRET_ACCESS_KEY: "fixture-secret",
      };
      const runtime = createRuntime(env, { webTemplate: template });
      try {
        expect(runtime.settings.mode).toBe("deployed");
        expect(runtime.settings.port).toBeUndefined();
        const health = await runtime.app.request("/api/health");
        expect(health.status).toBe(200);
        expect(await health.json()).toEqual({ status: "ok", version: "0.5.0", environment: tier });
        const homepage = await runtime.app.request("/");
        expect(homepage.status).toBe(200);
        expect(await homepage.text()).toContain(`<link rel="canonical" href="${origin}/" />`);
        expect(homepage.headers.get("X-Robots-Tag")).toBe("noindex");
        expect(
          (await runtime.app.request("/api/staff/dev/sign-in", { method: "POST" })).status,
        ).toBe(404);
        expect(
          runtime.featureChecks.find((check) => check.feature === "public-address")?.run,
        ).toBeDefined();
        expect(runtime.features).toContain("✓ Event images");
      } finally {
        await runtime.close();
      }
      expect(() => createRuntime({ ...env, S3_BUCKET: "fixture-invalid" })).toThrow("S3_BUCKET");
    }

    for (const NODE_ENV of ["development", "test"]) {
      const runtime = createRuntime({
        NODE_ENV,
        DATABASE_URL: database.url,
        PORT: "3102",
      });
      try {
        expect(runtime.settings.port).toBe(3102);
        expect(runtime.settings.mode).toBe(NODE_ENV === "test" ? "test" : "local");
        expect(await (await runtime.app.request("/api/health")).json()).toEqual({
          status: "ok",
          version: "dev",
        });
        expect(
          runtime.featureChecks.find((check) => check.feature === "public-address")?.run,
        ).toBeUndefined();
        expect(runtime.files).toBeUndefined();
      } finally {
        await runtime.close();
      }
    }
  } finally {
    await database.close();
  }
}, 30_000);
