import { authSessions, consumedLogins } from "@chalmers-choir/auth/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { createHash, createHmac, generateKeyPairSync, sign } from "node:crypto";
import { createApp } from "~/app";
import { createRuntime } from "~/runtime";
import { createHubSignIn, readBookieAuth } from "~/auth/hub-sign-in";
import { credentialDigest, createStaffResolver, staffSessionCookie } from "~/auth/sessions";
import { createVolunteerAccess } from "~/auth/volunteer-access";
import { log } from "~/log";
import { createPublicBooking } from "~/features/bookings/public-service";
import { createTestDatabase } from "../../support/test-db";

const origin = "https://bookie.chalmerssangkor.se";
const issuer = "https://portal.chalmerssangkor.se/api/auth";
const clientId = "bookie";
const clientSecret = "test-client-secret";
const rolesClaim = "https://chalmerssangkor.se/claims/bookie-roles";
const callbackPath = "/api/staff/hub/callback";
const authorizationEndpoint = `${issuer}/oauth2/authorize`;
const tokenEndpoint = `${issuer}/oauth2/token`;
const userInfoEndpoint = `${issuer}/oauth2/userinfo`;
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const kid = "integration-test";
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let app: ReturnType<typeof createApp>;
let tokenRequests = 0;
const authorizations = new Map<string, URLSearchParams>();

const userInfoClaims: Record<string, Record<string, unknown>> = {
  "ordinary-member": {},
  "other-role": { [rolesClaim]: ["other"] },
  "retired-boolean": { "https://chalmerssangkor.se/claims/bookie-organizer": true },
};

function challenge(verifier: string) {
  return createHash("sha256").update(verifier).digest("base64url");
}

function idToken(params: URLSearchParams, sub: string) {
  const now = Math.floor(Date.now() / 1000);
  const body = [
    { alg: "EdDSA", kid },
    {
      iss: issuer,
      sub,
      sid: "hub-session",
      aud: clientId,
      iat: now,
      exp: now + 300,
      nonce: params.get("nonce"),
    },
  ]
    .map((value) => Buffer.from(JSON.stringify(value)).toString("base64url"))
    .join(".");
  return `${body}.${sign(null, new TextEncoder().encode(body), privateKey).toString("base64url")}`;
}

beforeAll(async () => {
  database = await createTestDatabase();
  const auth = readBookieAuth({
    NODE_ENV: "production",
    APP_VERSION: "fixture",
    ENVIRONMENT: "production",
    APP_ORIGIN: origin,
    HUB_ISSUER: issuer,
    OIDC_CLIENT_ID: clientId,
    OIDC_CLIENT_SECRET: clientSecret,
    COOKIE_SECRET: "unit-test-cookie-secret".repeat(2),
  });
  if (!auth.config) throw new Error("Missing test Hub settings");
  const { db } = database;
  const hubSignIn = createHubSignIn(db, auth, async (url, options) => {
    if (url === `${issuer}/.well-known/openid-configuration`) {
      return Response.json({
        issuer,
        authorization_endpoint: authorizationEndpoint,
        token_endpoint: tokenEndpoint,
        userinfo_endpoint: userInfoEndpoint,
        jwks_uri: `${issuer}/jwks`,
        id_token_signing_alg_values_supported: ["EdDSA"],
      });
    }
    if (url === `${issuer}/jwks`) {
      return Response.json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid }] });
    }
    if (url === tokenEndpoint) {
      tokenRequests++;
      const authorization = new Headers(options.headers).get("authorization") ?? "";
      expect(authorization).toStartWith("Basic ");
      const credentials = Buffer.from(authorization.slice("Basic ".length), "base64").toString();
      expect(credentials.split(":").map(decodeURIComponent)).toEqual([clientId, clientSecret]);
      const form = new URLSearchParams(String(options.body));
      const code = form.get("code") ?? "";
      const params = authorizations.get(code);
      if (!params) return Response.json({ error: "invalid_grant" }, { status: 400 });
      expect(form.get("redirect_uri")).toBe(`${origin}${callbackPath}`);
      expect(challenge(form.get("code_verifier") ?? "")).toBe(params.get("code_challenge") ?? "");
      authorizations.delete(code); // Hub authorization codes are single-use.
      return Response.json({
        access_token: code,
        token_type: "Bearer",
        id_token: idToken(params, "test-hub-user"),
      });
    }
    if (url === userInfoEndpoint) {
      const code = new Headers(options.headers).get("authorization")?.slice("Bearer ".length);
      return Response.json({
        sub: code === "wrong-subject" ? "other-user" : "test-hub-user",
        name: "Test Organizer",
        ...(userInfoClaims[code ?? ""] ?? { [rolesClaim]: ["organizer"] }),
      });
    }
    throw new Error("Unknown test Hub endpoint");
  });
  app = createApp({
    reserveBooking: createPublicBooking(db),
    resolveStaffActor: createStaffResolver(db),
    volunteerAccess: createVolunteerAccess(db),
    hubSignIn,
  });
}, 30_000);

afterAll(async () => {
  await database?.close();
});

async function begin(code: string, options: { challenge?: string; silent?: boolean } = {}) {
  const query = new URLSearchParams();
  if (options.challenge) query.set("challenge", options.challenge);
  if (options.silent) query.set("prompt", "none");
  const start = await app.request(`/api/staff/hub/sign-in?${query}`);
  expect(start.status).toBe(303);
  const url = new URL(start.headers.get("location") ?? "");
  expect(`${url.origin}${url.pathname}`).toBe(authorizationEndpoint);
  expect(url.searchParams.get("scope")).toBe("openid profile");
  expect(url.searchParams.get("prompt")).toBe(options.silent && !options.challenge ? "none" : null);
  expect(url.searchParams.get("code_challenge_method")).toBe("S256");
  const cookie = start.headers.getSetCookie()[0] ?? "";
  expect(cookie).toStartWith("__Host-csk-bookie_login=");
  expect(cookie).toContain("SameSite=Lax");
  expect(cookie).toContain("Secure");
  authorizations.set(code, url.searchParams);
  const callback = `${callbackPath}?${new URLSearchParams({
    code,
    state: url.searchParams.get("state") ?? "",
  })}`;
  return { callback, cookie: cookie.split(";")[0] ?? "" };
}

test("issues a web Organizer cookie only after the Hub validates identity and access", async () => {
  const { callback, cookie } = await begin("eligible-web", { silent: true });
  const response = await app.request(callback, { headers: { cookie } });
  expect(response.headers.get("location")).toBe("/staff");
  expect(response.headers.get("cache-control")).toBe("no-store");
  const session = response.headers
    .getSetCookie()
    .find((value) => value.startsWith(`${staffSessionCookie}=`));
  expect(session).toContain("HttpOnly");
  expect(session).toContain("Secure");
  expect(session).toContain("SameSite=Strict");
  expect(session).toContain("Path=/api/staff");
  expect(session).toMatch(/Max-Age=1439\d|Max-Age=14400/);
  const sessionHeaders = { cookie: session?.split(";")[0] ?? "" };
  const token = sessionHeaders.cookie.slice(staffSessionCookie.length + 1);
  const [stored] = await database.db
    .select()
    .from(authSessions)
    .where(eq(authSessions.tokenDigest, credentialDigest(token)));
  expect(stored).toMatchObject({ issuer, subject: "test-hub-user", sid: "hub-session" });
  expect(stored!.expiresAt.getTime() - stored!.issuedAt.getTime()).toBeLessThanOrEqual(
    4 * 60 * 60 * 1000,
  );
  expect(
    await (await app.request("/api/staff/session", { headers: sessionHeaders })).json(),
  ).toMatchObject({ role: "organizer" });
  expect(
    (await app.request("/api/staff/sign-out", { method: "POST", headers: sessionHeaders })).status,
  ).toBe(204);
  expect((await app.request("/api/staff/session", { headers: sessionHeaders })).status).toBe(401);
});

test("rejects a client-secret-signed transaction cookie without exchanging the authorization code", async () => {
  const { callback, cookie } = await begin("legacy-cookie");
  const separator = cookie.indexOf("=");
  const name = cookie.slice(0, separator);
  const signedValue = decodeURIComponent(cookie.slice(separator + 1));
  const value = signedValue.slice(0, signedValue.lastIndexOf("."));
  // The former cookie used the OIDC client secret rather than the dedicated cookie secret.
  const legacySignature = createHmac("sha256", clientSecret).update(value).digest("base64");
  const legacyCookie = `${name}=${encodeURIComponent(`${value}.${legacySignature}`)}`;
  const before = tokenRequests;
  const response = await app.request(callback, { headers: { cookie: legacyCookie } });
  expect(response.headers.get("location")).toBe("/staff?hub=failed");
  expect(response.headers.get("set-cookie")).not.toContain(`${staffSessionCookie}=`);
  expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
  expect(tokenRequests).toBe(before);
});

test("shared login consumption rejects concurrent replay before exchanging a second authorization code", async () => {
  const { callback, cookie } = await begin("provider-single-use");
  const before = tokenRequests;
  const responses = await Promise.all([
    app.request(callback, { headers: { cookie } }),
    app.request(callback, { headers: { cookie } }),
  ]);
  expect(responses.map((response) => response.headers.get("location")).sort()).toEqual([
    "/staff",
    "/staff?hub=failed",
  ]);
  expect(tokenRequests - before).toBe(1);
  for (const response of responses)
    expect(response.headers.getSetCookie()[0]).toContain("Max-Age=0");
  const state = new URL(callback, origin).searchParams.get("state")!;
  const [consumed] = await database.db
    .select()
    .from(consumedLogins)
    .where(eq(consumedLogins.digest, credentialDigest(state)));
  expect(consumed).toBeDefined();
  const second = new URL(callback, origin);
  second.searchParams.set("code", "another-code");
  const replay = await app.request(second.pathname + second.search, { headers: { cookie } });
  expect(replay.headers.get("location")).toBe("/staff?hub=failed");
  expect(tokenRequests - before).toBe(1);
});

test("a silent Hub check that requires interaction preserves manual staff sign-in", async () => {
  const { callback, cookie } = await begin("needs-login", { silent: true });
  const failed = new URL(callback, origin);
  failed.searchParams.delete("code");
  failed.searchParams.set("error", "login_required");
  const before = tokenRequests;
  const response = await app.request(failed.pathname + failed.search, { headers: { cookie } });
  expect(response.headers.get("location")).toBe("/staff?hub=manual");
  expect(response.headers.get("set-cookie")).not.toContain(`${staffSessionCookie}=`);
  expect(tokenRequests).toBe(before);

  failed.searchParams.set("state", "wrong");
  const unbound = await app.request(failed.pathname + failed.search, { headers: { cookie } });
  expect(unbound.headers.get("location")).toBe("/staff?hub=failed");
});

test("rejects an unbound callback, the wrong UserInfo subject and identities without the organizer role", async () => {
  const unbound = await begin("unbound");
  const before = tokenRequests;
  const response = await app.request(unbound.callback);
  expect(response.headers.get("location")).toBe("/staff?hub=failed");
  expect(tokenRequests).toBe(before);

  for (const [code, result] of [
    ["wrong-subject", "failed"],
    ["ordinary-member", "denied"],
    ["other-role", "denied"],
    ["retired-boolean", "denied"],
  ] as const) {
    const { callback, cookie } = await begin(code);
    const response = await app.request(callback, { headers: { cookie } });
    expect(response.headers.get("location")).toBe(`/staff?hub=${result}`);
    expect(response.headers.get("set-cookie")).not.toContain(`${staffSessionCookie}=`);
  }
});

test("exchanges an app-bound callback once, even with concurrent redemption", async () => {
  const verifier = "v".repeat(43);
  const { callback, cookie } = await begin("eligible-native", { challenge: challenge(verifier) });
  const response = await app.request(callback, { headers: { cookie } });
  const returned = new URL(response.headers.get("location") ?? "");
  expect(returned.protocol).toBe("se.csk.bookie.auth:");
  expect(returned.host).toBe("sign-in");
  const code = returned.searchParams.get("code");
  expect(code).toHaveLength(43);
  expect(response.headers.get("set-cookie")).not.toContain(`${staffSessionCookie}=`);

  const redeem = (verifier: string) =>
    app.request("/api/staff/hub/redeem", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, verifier }),
    });
  expect((await redeem("x".repeat(43))).status).toBe(401);
  const results = await Promise.all([redeem(verifier), redeem(verifier)]);
  expect(results.map((result) => result.status).sort()).toEqual([200, 401]);
  const issued = results.find((result) => result.ok);
  if (!issued) throw new Error("No native session issued");
  const { token } = await issued.json();
  const [stored] = await database.db
    .select()
    .from(authSessions)
    .where(eq(authSessions.tokenDigest, credentialDigest(token)));
  expect(stored).toMatchObject({ issuer, subject: "test-hub-user", sid: "hub-session" });
  expect(stored!.expiresAt.getTime() - stored!.issuedAt.getTime()).toBeLessThanOrEqual(
    4 * 60 * 60 * 1000,
  );
  const identity = await app.request("/api/staff/session", {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(await identity.json()).toMatchObject({ role: "organizer" });
});

test("logs why a sign-in failed, without the callback's code", async () => {
  const warn = spyOn(log, "warn").mockImplementation(() => {});
  const error = spyOn(log, "error").mockImplementation(() => {});
  try {
    const { callback, cookie } = await begin("logged");
    const refused = new URL(callback, origin);
    refused.searchParams.set("error", "access_denied");
    await app.request(callback);
    await app.request(`${callback}x`, { headers: { cookie } });
    await app.request(refused.pathname + refused.search, { headers: { cookie } });
    expect(warn.mock.calls).toEqual([
      ["auth.sign_in_failed", { method: "hub", reason: "expired" }],
      ["auth.sign_in_failed", { method: "hub", reason: "state_mismatch" }],
      ["auth.sign_in_failed", { method: "hub", reason: "refused_by_hub" }],
    ]);

    const failing = await begin("wrong-subject");
    await app.request(failing.callback, { headers: { cookie: failing.cookie } });
    expect(error.mock.calls).toEqual([
      ["auth.sign_in_failed", { method: "hub", reason: "exchange_failed" }],
    ]);
  } finally {
    warn.mockRestore();
    error.mockRestore();
  }
});

test("the runtime keeps public APIs available when Hub is entirely unconfigured", async () => {
  const staging = {
    DATABASE_URL: database.url,
    NODE_ENV: "production",
    ENVIRONMENT: "staging",
    APP_ORIGIN: "https://staging-bookie.chalmerssangkor.se",
    APP_VERSION: "0.5.0",
    S3_ENDPOINT: "https://staging-s3.chalmerssangkor.se",
    S3_REGION: "garage",
    S3_BUCKET: "csk-bookie",
    S3_ACCESS_KEY_ID: "fixture-key",
    S3_SECRET_ACCESS_KEY: "fixture-secret",
  };
  for (const env of [
    { DATABASE_URL: database.url, NODE_ENV: "test", ENVIRONMENT: "test" },
    staging,
  ]) {
    const runtime = createRuntime(env);
    try {
      expect(runtime.features).toContain("✗ Hub sign-in disabled");
      expect(runtime.features).toContain("✗ Website revalidation disabled (no Service Client)");
      expect(await (await runtime.app.request("/api/staff/hub")).json()).toEqual({
        enabled: false,
      });
      expect((await runtime.app.request("/api/events")).status).toBe(200);
      // Even without human sign-in credentials, deployed diagnostics verify machine tokens.
      expect((await runtime.app.request("/api/ops/feature-health")).status).toBe(
        env.NODE_ENV === "production" ? 401 : 503,
      );
    } finally {
      await runtime.close();
    }
  }
  expect(() => createRuntime({ ...staging, OIDC_CLIENT_ID: "partial" })).toThrow(
    "OIDC_CLIENT_SECRET",
  );
});
