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
        OIDC_CLIENT_ID: "fixture",
        OIDC_CLIENT_SECRET: "fixture-client-secret",
        COOKIE_SECRET: "fixture-cookie-secret".repeat(2),
        API_CLIENT_ID: "fixture-service",
        API_CLIENT_SECRET: "fixture-service-secret",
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
        const diagnostics = await runtime.app.request("/api/ops/feature-health");
        expect(diagnostics.status).toBe(401);
        expect(diagnostics.headers.get("Cache-Control")).toBe("no-store");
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
        expect(runtime.features).toContain("✓ Hub sign-in");
        expect(runtime.features).toContain("✓ Website revalidation");
        expect(await (await runtime.app.request("/api/staff/hub")).json()).toEqual({
          enabled: true,
        });
      } finally {
        await runtime.close();
      }
      expect(() => createRuntime({ ...env, API_CLIENT_SECRET: "" })).toThrow("API_CLIENT_SECRET");
      expect(() => createRuntime({ ...env, S3_BUCKET: "fixture-invalid" })).toThrow("S3_BUCKET");
      expect(() => createRuntime({ ...env, S3_ENDPOINT: "http://127.0.0.1:3900" })).toThrow(
        "S3_ENDPOINT",
      );
      expect(() =>
        createRuntime({ ...env, OIDC_ISSUER: "https://foreign.example/api/auth" }),
      ).toThrow("OIDC_ISSUER");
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
        expect((await runtime.app.request("/api/ops/feature-health")).status).toBe(503);
      } finally {
        await runtime.close();
      }
    }
    const local = createRuntime({
      NODE_ENV: "test",
      APP_ORIGIN: "http://127.0.0.1:5174",
      DATABASE_URL: database.url,
      S3_ENDPOINT: "http://127.0.0.1:3900",
      S3_REGION: "garage",
      S3_BUCKET: "fixture-local",
      S3_ACCESS_KEY_ID: "fixture-key",
      S3_SECRET_ACCESS_KEY: "fixture-secret",
      HUB_ISSUER: "https://test-hub.example.test/api/auth",
      OIDC_CLIENT_ID: "fixture",
      OIDC_CLIENT_SECRET: "fixture-client-secret",
      COOKIE_SECRET: "fixture-cookie-secret".repeat(2),
    });
    try {
      expect(local.settings.mode).toBe("test");
      expect(local.files).toBeDefined();
      expect(await (await local.app.request("/api/staff/hub")).json()).toEqual({ enabled: true });
      expect((await local.app.request("/api/staff/dev/sign-in", { method: "POST" })).status).toBe(
        404,
      );
    } finally {
      await local.close();
    }
  } finally {
    await database.close();
  }
}, 30_000);
