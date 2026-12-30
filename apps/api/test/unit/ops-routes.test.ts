import { expect, test } from "bun:test";
import { applicationApi } from "@chalmers-choir/api";
import { CheckError, createCheckRunner } from "@chalmers-choir/maintenance/checks";
import type { RemoteCommandAudit } from "@chalmers-choir/maintenance/commands";
import { diagnosticResult } from "@chalmers-choir/maintenance/diagnostics";
import { applicationRuntime } from "@chalmers-choir/runtime";
import { createApp } from "~/app";
import { createFeatureReader } from "~/feature-checks";
import type { EventFiles } from "~/features/event-images/storage";
import { diagnosticReader } from "~/features/ops/diagnostics";
import { createOpsReceiver, storageCleanupScope } from "~/features/ops/receiver";

import { resource, clientId, runtime, jwk, bearer, provider } from "../support/ops-service";

const database = {
  cutoff: "2026-12-29T00:00:00Z",
  live: 2,
  nonLive: 3,
  awaitingEligibility: 1,
  eligible: 1,
  retryDeferred: 1,
};
const totals = {
  total: { count: 4, bytes: 10 },
  live: { count: 1, bytes: 1 },
  nonLive: { count: 1, bytes: 2 },
  unmatched: { count: 1, bytes: 3 },
  unmanaged: { count: 1, bytes: 4 },
};
type Snapshot = Awaited<ReturnType<EventFiles["diagnostics"]>>;

function fixture({
  partial = false,
  unavailable = false,
  fetch = provider,
  cleanup,
}: {
  partial?: boolean;
  unavailable?: boolean;
  fetch?: typeof provider;
  cleanup?: EventFiles["cleanup"];
} = {}) {
  const audit: RemoteCommandAudit[] = [];
  let staffAuthCalls = 0;
  let scanCalls = 0;
  let countCalls = 0;
  let checkCalls = 0;
  const checks = createCheckRunner([
    {
      feature: "database",
      run: async () => {
        checkCalls++;
      },
      reuseMs: 60_000,
    },
    { feature: "images" },
    {
      feature: "hub-sign-in",
      run: async () => {
        throw new CheckError("private-provider-reason");
      },
    },
  ]);
  const ops = createOpsReceiver(
    runtime,
    applicationApi(runtime, { env: {} }),
    checks,
    {
      cleanup,
      async diagnostics({ scanInventory = false } = {}): Promise<Snapshot> {
        if (!scanInventory) {
          countCalls++;
          return { database, inventory: { status: "not-requested" } };
        }
        scanCalls++;
        return {
          database,
          inventory: unavailable
            ? { status: "unavailable" }
            : partial
              ? { status: "partial", reason: "limit", ...totals }
              : { status: "complete", ...totals },
        };
      },
    },
    fetch,
    (event) => {
      audit.push(event);
    },
  );
  const app = createApp({
    reserveBooking: async () => {
      throw Error("Unexpected booking");
    },
    ops,
    resolveStaffActor: async () => {
      staffAuthCalls++;
      return { id: "fixture", role: "organizer" };
    },
  });
  return { app, audit, calls: () => ({ staffAuthCalls, scanCalls, countCalls, checkCalls }) };
}

async function read(
  app: ReturnType<typeof createApp>,
  path: string,
  authorization?: string,
  options: RequestInit = {},
) {
  const headers = new Headers(options.headers);
  if (authorization) headers.set("Authorization", authorization);
  const response = await app.request(resource + "/api/ops/" + path, { ...options, headers });
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  return { status: response.status, body: await response.json() };
}

test("disabled Ops routes fail closed even for an authenticated Organizer", async () => {
  let staffCalls = 0;
  const app = createApp({
    reserveBooking: async () => {
      throw Error("Unexpected booking");
    },
    resolveStaffActor: async () => {
      staffCalls++;
      return { id: "fixture", role: "organizer" };
    },
  });
  expect(
    await read(app, "feature-health", undefined, {
      headers: { Cookie: "csk-bookie_session=fixture" },
    }),
  ).toEqual({
    status: 503,
    body: { code: "diagnostics_disabled" },
  });
  expect(staffCalls).toBe(0);
  expect(
    createOpsReceiver(runtime, applicationApi(runtime, { env: {} }), createCheckRunner([])),
  ).toBeDefined();
  const wrongApp = applicationRuntime("klokkylen", {
    NODE_ENV: "production",
    ENVIRONMENT: "staging",
    APP_ORIGIN: "https://staging-klokkylen.chalmerssangkor.se",
    APP_VERSION: "1.2.3",
  });
  expect(
    createOpsReceiver(wrongApp, applicationApi(wrongApp, { env: {} }), createCheckRunner([])),
  ).toBeUndefined();
  const local = applicationRuntime("csk-bookie", { NODE_ENV: "development" });
  expect(
    createOpsReceiver(local, applicationApi(local, { env: {} }), createCheckRunner([])),
  ).toBeUndefined();
});

test("verifies the machine bearer for every endpoint, not a browser cookie or delegated user", async () => {
  const { app, calls } = fixture();
  for (const path of [
    "feature-health",
    "diagnostics",
    "diagnostics/storage",
    "diagnostics/storage-inventory",
    "maintenance",
  ]) {
    expect(
      (
        await read(app, path, undefined, {
          headers: { Cookie: "__Host-csk-bookie_session=admin-fixture" },
        })
      ).status,
    ).toBe(401);
    expect((await read(app, path, "Bearer invalid")).status).toBe(401);
  }
  const invalid = [
    { sub: "wrong-client", client_id: clientId },
    { sub: clientId, client_id: undefined },
    { sub: clientId, client_id: clientId, azp: "different-client" },
    { aud: "https://bookie.chalmerssangkor.se" },
    { iss: "https://portal.chalmerssangkor.se/api/auth" },
    { sub: "user", act: { sub: clientId }, sid: "fixture-session" },
    { exp: 1 },
  ];
  for (const claims of invalid)
    expect((await read(app, "diagnostics/storage", await bearer(claims))).status).toBe(401);
  expect(
    await read(app, "diagnostics/storage", await bearer({ scope: "api:csk-bookie.other.read" })),
  ).toEqual({
    status: 403,
    body: { code: "insufficient_scope" },
  });
  expect(calls()).toEqual({ staffAuthCalls: 0, scanCalls: 0, countCalls: 0, checkCalls: 0 });

  const unavailable = fixture({
    fetch: async () => {
      throw Error("private-provider-reason");
    },
  });
  expect(await read(unavailable.app, "feature-health", await bearer())).toEqual({
    status: 503,
    body: { code: "hub_unavailable" },
  });
});

test("accepts any verified machine identity granted the exact diagnostics scope", async () => {
  const { app, calls } = fixture();
  for (const id of [clientId, "second-authorized-machine"]) {
    const authorization = await bearer({ sub: id, client_id: id });
    expect((await read(app, "feature-health", authorization)).status).toBe(200);
    expect((await read(app, "diagnostics/storage", authorization)).status).toBe(200);
  }
  const denied = await bearer({
    sub: "second-authorized-machine",
    client_id: "second-authorized-machine",
    scope: "api:csk-bookie.other.read",
  });
  expect((await read(app, "diagnostics/storage", denied)).status).toBe(403);
  expect(calls().staffAuthCalls).toBe(0);
});

test("observes existing feature checks and returns only explicit read-only descriptors", async () => {
  const { app, calls } = fixture();
  const authorization = await bearer();
  const feature = await read(app, "feature-health", authorization);
  expect(feature.status).toBe(200);
  expect(feature.body).toMatchObject({
    runtime: runtime.public,
    checks: [
      { feature: "database", state: "ok", checkedAt: expect.any(String), reuseMs: 60_000 },
      { feature: "images", state: "off", checkedAt: expect.any(String), reuseMs: 0 },
      {
        feature: "hub-sign-in",
        state: "failed",
        reason: "error",
        checkedAt: expect.any(String),
        reuseMs: 0,
      },
    ],
  });
  expect(JSON.stringify(feature.body)).not.toContain("private-provider-reason");
  await read(app, "feature-health", authorization);
  expect(calls().checkCalls).toBe(1);
  const catalogue = await read(app, "diagnostics", authorization);
  expect(catalogue.status).toBe(200);
  expect(catalogue.body.runtime).toEqual(runtime.public);
  expect(catalogue.body.diagnostics.map(({ id }: { id: string }) => id)).toEqual([
    "storage",
    "storage-inventory",
  ]);
  for (const entry of catalogue.body.diagnostics)
    expect(entry).toMatchObject({
      effect: "read",
      environments: ["development", "staging", "production"],
      parameters: [],
    });
  expect(await read(app, "diagnostics/cleanup", authorization)).toEqual({
    status: 404,
    body: { code: "not_found" },
  });
  expect(await read(app, "diagnostics/storage", authorization, { method: "POST" })).toEqual({
    status: 405,
    body: { code: "method_not_allowed" },
  });
  expect(calls()).toEqual({ staffAuthCalls: 0, scanCalls: 0, countCalls: 0, checkCalls: 1 });
});

test("storage counts are independent of inventory and repeated inventory requests share one scan", async () => {
  const { app, calls } = fixture();
  const authorization = await bearer();
  expect(await read(app, "diagnostics/storage", authorization)).toMatchObject({
    status: 200,
    body: {
      runtime: runtime.public,
      result: {
        state: "ok",
        checkedAt: expect.any(String),
        values: {
          cutoffMs: Date.parse(database.cutoff),
          liveCount: 2,
          nonLiveCount: 3,
          awaitingEligibilityCount: 1,
          eligibleCount: 1,
          retryDeferredCount: 1,
        },
      },
    },
  });
  expect(calls().scanCalls).toBe(0);
  const results = await Promise.all([
    read(app, "diagnostics/storage-inventory", authorization),
    read(app, "diagnostics/storage-inventory", authorization),
  ]);
  expect(calls().scanCalls).toBe(1);
  expect(results[0]).toEqual(results[1]);
  expect(results[0]).toMatchObject({
    status: 200,
    body: {
      result: {
        state: "ok",
        values: {
          inventoryComplete: true,
          totalCount: 4,
          totalBytes: 10,
          observedCount: 4,
          observedBytes: 10,
          observedLiveCount: 1,
          observedLiveBytes: 1,
          observedNonLiveCount: 1,
          observedNonLiveBytes: 2,
          observedUnmatchedCount: 1,
          observedUnmatchedBytes: 3,
          observedUnmanagedCount: 1,
          observedUnmanagedBytes: 4,
        },
      },
    },
  });
  const partial = fixture({ partial: true });
  expect(await read(partial.app, "diagnostics/storage-inventory", authorization)).toMatchObject({
    status: 200,
    body: {
      result: {
        state: "partial",
        values: {
          inventoryComplete: false,
          totalCount: null,
          totalBytes: null,
          observedCount: 4,
          observedBytes: 10,
        },
      },
    },
  });
  const unavailable = fixture({ unavailable: true });
  const reply = await read(unavailable.app, "diagnostics/storage-inventory", authorization);
  expect(reply).toMatchObject({
    status: 200,
    body: { result: { state: "unavailable", checkedAt: expect.any(String) } },
  });
  expect(reply.body.result.values).toBeUndefined();
});

test("a deadline does not allow a second scan while the old provider is still stuck", async () => {
  const work = Promise.withResolvers<ReturnType<typeof diagnosticResult>>();
  let calls = 0;
  const read = diagnosticReader(
    () => {
      calls++;
      return work.promise;
    },
    { ttlMs: 0, timeoutMs: 5 },
  );
  expect((await read()).state).toBe("unavailable");
  expect((await read()).state).toBe("unavailable");
  expect(calls).toBe(1);
  work.resolve(diagnosticResult({ totalCount: 1 }));
  await Bun.sleep(1);
  expect((await read()).state).toBe("ok");
  expect(calls).toBe(2);
});

test("the production machine endpoint preserves only the safe website waiting classification", async () => {
  const productionResource = "https://bookie.chalmerssangkor.se";
  const productionIssuer = "https://portal.chalmerssangkor.se/api/auth";
  const productionRuntime = applicationRuntime("csk-bookie", {
    NODE_ENV: "production",
    ENVIRONMENT: "production",
    APP_ORIGIN: productionResource,
    APP_VERSION: "1.2.3",
  });
  const checks = createFeatureReader(
    [
      {
        feature: "website",
        run: async () => {
          throw new CheckError("http_404");
        },
      },
      {
        feature: "payments",
        run: async () => {
          throw new CheckError("http_403");
        },
      },
    ],
    { production: true },
  );
  const app = createApp({
    reserveBooking: async () => {
      throw Error("Unexpected booking");
    },
    ops: createOpsReceiver(
      productionRuntime,
      applicationApi(productionRuntime, { env: {} }),
      checks,
      undefined,
      async (url) => {
        if (url === productionIssuer + "/.well-known/openid-configuration")
          return Response.json({ issuer: productionIssuer, jwks_uri: productionIssuer + "/keys" });
        if (url === productionIssuer + "/keys") return Response.json({ keys: [jwk] });
        throw Error("Unexpected fixture URL");
      },
    ),
  });
  const response = await app.request(productionResource + "/api/ops/feature-health", {
    headers: { Authorization: await bearer({ iss: productionIssuer, aud: productionResource }) },
  });
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  const body = await response.json();
  expect(body).toMatchObject({
    runtime: productionRuntime.public,
    checks: [
      { feature: "website", state: "failed", reason: "http_4xx", reuseMs: 0 },
      { feature: "payments", state: "failed", reason: "error", reuseMs: 0 },
    ],
  });
  expect(JSON.stringify(body)).not.toContain("http_404");
  expect(JSON.stringify(body)).not.toContain("http_403");
});

const newCommandRequest = () => ({
  requestId: crypto.randomUUID(),
  expectedVersion: runtime.version,
  actorId: "github:1234",
});
async function executeCleanup(
  app: ReturnType<typeof createApp>,
  authorization?: string,
  input: unknown = newCommandRequest(),
) {
  return read(app, "maintenance/storage-cleanup", authorization, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

test("lists only enabled cleanup without executing it; diagnostics scope cannot execute", async () => {
  let count = 0;
  const { app, audit } = fixture({
    cleanup: async () => {
      count++;
      return { deleted: 1, failed: 0 };
    },
  });
  const authorization = await bearer();
  expect(await read(app, "maintenance", authorization)).toMatchObject({
    status: 200,
    body: {
      runtime: runtime.public,
      commands: [
        {
          id: "storage-cleanup",
          effect: "write",
          destructive: true,
          environments: ["development", "staging", "production"],
          parameters: [],
          metricKeys: ["deleted", "failed"],
        },
      ],
    },
  });
  expect(await executeCleanup(app, authorization)).toEqual({
    status: 403,
    body: { code: "insufficient_scope" },
  });
  expect(await executeCleanup(app)).toMatchObject({ status: 401, body: { code: "invalid_token" } });
  expect(
    await executeCleanup(
      app,
      await bearer({
        scope: storageCleanupScope,
        sub: "member",
        act: { sub: clientId },
        sid: "session",
      }),
    ),
  ).toMatchObject({ status: 401 });
  expect(
    await executeCleanup(
      app,
      await bearer({
        scope: storageCleanupScope,
        aud: "https://bookie.chalmerssangkor.se",
      }),
    ),
  ).toMatchObject({ status: 401 });
  expect(
    await executeCleanup(app, await bearer({ scope: storageCleanupScope + ".extra" })),
  ).toMatchObject({ status: 403 });
  expect(count).toBe(0);
  expect(audit).toEqual([]);
  const disabled = fixture();
  expect(await read(disabled.app, "maintenance", authorization)).toEqual({
    status: 200,
    body: { runtime: runtime.public, commands: [] },
  });
  expect(await executeCleanup(disabled.app, await bearer({ scope: storageCleanupScope }))).toEqual({
    status: 404,
    body: { code: "not-found" },
  });
});

test("a bounded valid request executes once and audits the verified service separately from the asserted actor", async () => {
  let count = 0;
  const { app, audit } = fixture({
    cleanup: async () => {
      count++;
      return { deleted: 3, failed: 1 };
    },
  });
  const service = await bearer({ scope: storageCleanupScope });
  expect(await read(app, "maintenance", service)).toMatchObject({ status: 403 });
  const input = newCommandRequest();
  const result = await executeCleanup(app, service, input);
  expect(result).toMatchObject({
    status: 200,
    body: {
      runtime: runtime.public,
      commandId: "storage-cleanup",
      requestId: input.requestId,
      outcome: "partial",
      startedAt: expect.any(String),
      reportedAt: expect.any(String),
      values: { deleted: 3, failed: 1 },
    },
  });
  expect(await executeCleanup(app, service, input)).toEqual(result);
  expect(count).toBe(1);
  expect(audit).toMatchObject([
    {
      phase: "started",
      verifiedServiceId: clientId,
      assertedActorId: input.actorId,
      requestId: input.requestId,
    },
    {
      phase: "reported",
      verifiedServiceId: clientId,
      assertedActorId: input.actorId,
      requestId: input.requestId,
      outcome: "partial",
    },
  ]);
  expect(await executeCleanup(app, service, { ...input, actorId: "github:999" })).toMatchObject({
    status: 409,
    body: { code: "request-conflict" },
  });
  expect(
    await executeCleanup(app, service, { ...newCommandRequest(), expectedVersion: "0.0.0" }),
  ).toMatchObject({
    status: 409,
    body: { code: "version-mismatch" },
  });
  expect(
    await executeCleanup(app, service, { ...newCommandRequest(), path: "/tmp/secret" }),
  ).toMatchObject({
    status: 400,
    body: { code: "invalid-request" },
  });
  expect(
    await executeCleanup(app, service, { ...newCommandRequest(), actorId: "a-user" }),
  ).toMatchObject({
    status: 400,
    body: { code: "invalid-request" },
  });
  expect(
    await executeCleanup(app, service, { ...newCommandRequest(), actorId: "x".repeat(3000) }),
  ).toMatchObject({
    status: 400,
    body: { code: "invalid-request" },
  });
  expect(
    await read(app, "maintenance/storage-cleanup", service, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify(input),
    }),
  ).toMatchObject({ status: 400, body: { code: "invalid-request" } });
  expect(
    await read(app, "maintenance/auth-cleanup", service, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),
  ).toMatchObject({ status: 405 });
  expect(count).toBe(1);
  expect(audit).toHaveLength(2);
});

test("rejects conflicting cleanup while an earlier operation is still running", async () => {
  let count = 0;
  const started = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<{ deleted: number; failed: number }>();
  const { app } = fixture({
    cleanup: () => {
      count++;
      started.resolve();
      return pending.promise;
    },
  });
  const service = await bearer({ scope: storageCleanupScope });
  const input = newCommandRequest();
  const first = executeCleanup(app, service, input);
  await started.promise;
  expect(await executeCleanup(app, service)).toMatchObject({ status: 409, body: { code: "busy" } });
  pending.resolve({ deleted: 0, failed: 1 });
  expect(await first).toMatchObject({
    status: 200,
    body: { outcome: "failed", values: { deleted: 0, failed: 1 } },
  });
  expect(count).toBe(1);
});
