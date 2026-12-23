import { randomBytes } from "node:crypto";
import { fetchWithRequestId } from "@chalmers-choir/logging";
import { and, eq, gt, lte } from "drizzle-orm";
import * as oidc from "openid-client";
import type { Database, Transaction } from "~/db/client";
import { hasBookieOrganizerRole } from "./bookie-roles";
import { hubCallbackPath } from "./hub-contracts";
import { log } from "~/log";
import { credentialDigest, issueStaffSession, organizerSessionLifetimeMs } from "./sessions";
import { hubSignInCodes, staffActors } from "./tables";

const handoffMs = 90 * 1000;

/**
 * Hub sign-in for staff. Off while any setting is missing, so a stack can start
 * before Bookie has a Hub client. A setting that is present but invalid stops the API.
 */
export function readHubConfig(env: NodeJS.ProcessEnv) {
  const { OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET, APP_ORIGIN } = env;
  const issuer = OIDC_ISSUER ? URL.parse(OIDC_ISSUER) : null;
  const origin = APP_ORIGIN ? URL.parse(APP_ORIGIN) : null;
  const localOrigin =
    env.NODE_ENV === "development" &&
    origin?.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
  if (
    OIDC_ISSUER &&
    (!issuer ||
      issuer.protocol !== "https:" ||
      issuer.username ||
      issuer.password ||
      issuer.search ||
      issuer.hash)
  )
    throw new Error("Invalid OIDC_ISSUER");
  if (
    APP_ORIGIN &&
    (!origin ||
      (origin.protocol !== "https:" && !localOrigin) ||
      origin.href !== origin.origin + "/")
  )
    throw new Error("Invalid APP_ORIGIN");
  if (!issuer || !origin || !OIDC_ISSUER || !OIDC_CLIENT_ID || !OIDC_CLIENT_SECRET)
    return undefined;
  return {
    issuer,
    expectedIssuer: OIDC_ISSUER,
    origin,
    clientId: OIDC_CLIENT_ID,
    clientSecret: OIDC_CLIENT_SECRET,
  };
}

export type HubConfig = NonNullable<ReturnType<typeof readHubConfig>>;

/**
 * CSK Hub's server metadata for Bookie's client, fetched once and fetched again after a failure.
 * `fetchHub` replaces `fetch` for discovery and every later Hub request, for tests.
 */
export function createHubDiscovery(
  settings: HubConfig,
  fetchHub = fetchWithRequestId as oidc.CustomFetch,
) {
  let discovery: Promise<oidc.Configuration> | undefined;
  return function discover() {
    discovery ??= oidc
      .discovery(
        settings.issuer,
        settings.clientId,
        { token_endpoint_auth_method: "client_secret_basic" },
        oidc.ClientSecretBasic(settings.clientSecret),
        {
          timeout: 10,
          execute: [oidc.enableNonRepudiationChecks],
          [oidc.customFetch]: fetchHub,
        },
      )
      .then((config) => {
        if (config.serverMetadata().issuer !== settings.expectedIssuer) {
          throw new Error("CSK Hub discovery issuer mismatch");
        }
        return config;
      })
      .catch((error: unknown) => {
        discovery = undefined;
        throw error;
      });
    return discovery;
  };
}

export function createHubSignIn(
  db: Database,
  settings: HubConfig,
  fetchDiscoveryAndTokens?: oidc.CustomFetch,
) {
  const redirectUri = new URL(hubCallbackPath, settings.origin).href;
  const discover = createHubDiscovery(settings, fetchDiscoveryAndTokens);

  async function begin(prompt?: "none") {
    const config = await discover();
    const verifier = oidc.randomPKCECodeVerifier();
    const state = oidc.randomState();
    const nonce = oidc.randomNonce();
    const authorization = oidc.buildAuthorizationUrl(config, {
      redirect_uri: redirectUri,
      scope: "openid profile",
      ...(prompt ? { prompt } : {}),
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      code_challenge_method: "S256",
      state,
      nonce,
    });
    return { authorization, verifier, state, nonce };
  }

  async function finish(
    search: string,
    transaction: { verifier: string; state: string; nonce: string },
  ) {
    const callback = new URL(redirectUri);
    callback.search = search;
    const config = await discover();
    const tokens = await oidc.authorizationCodeGrant(config, callback, {
      pkceCodeVerifier: transaction.verifier,
      expectedState: transaction.state,
      expectedNonce: transaction.nonce,
    });
    const claims = tokens.claims();
    if (!claims?.sub) throw new Error("Missing Hub subject");
    const profile = await oidc.fetchUserInfo(config, tokens.access_token, claims.sub);
    if (!hasBookieOrganizerRole(profile)) return null;
    const displayName = typeof profile.name === "string" ? profile.name.trim() || null : null;

    const [actor] = await db
      .insert(staffActors)
      .values({
        providerIssuer: claims.iss,
        providerSubject: claims.sub,
        role: "organizer",
        displayName,
      })
      .onConflictDoUpdate({
        target: [staffActors.providerIssuer, staffActors.providerSubject],
        set: { displayName, role: "organizer" },
      })
      .returning({ id: staffActors.id });
    if (!actor) throw new Error("Could not save Hub staff identity");
    return actor.id;
  }

  async function issueSession(connection: Database | Transaction, actorId: string) {
    const expiresAt = new Date(Date.now() + organizerSessionLifetimeMs);
    const token = await issueStaffSession(connection, { actorId, grantId: null, expiresAt });
    log.audit("auth.signed_in", { method: "hub", actorId });
    return { token, expiresAt };
  }

  async function createHandoff(actorId: string, challenge: string) {
    const code = randomBytes(32).toString("base64url");
    const now = new Date();
    await db.transaction(async (tx) => {
      await tx.delete(hubSignInCodes).where(lte(hubSignInCodes.expiresAt, now));
      await tx.insert(hubSignInCodes).values({
        digest: credentialDigest(code),
        actorId,
        challenge,
        expiresAt: new Date(now.getTime() + handoffMs),
      });
    });
    return code;
  }

  async function redeem(code: string, verifier: string) {
    const challenge = await oidc.calculatePKCECodeChallenge(verifier);
    return db.transaction(async (tx) => {
      const [handoff] = await tx
        .delete(hubSignInCodes)
        .where(
          and(
            eq(hubSignInCodes.digest, credentialDigest(code)),
            eq(hubSignInCodes.challenge, challenge),
            gt(hubSignInCodes.expiresAt, new Date()),
          ),
        )
        .returning({ actorId: hubSignInCodes.actorId });
      if (!handoff) return null;
      return issueSession(tx, handoff.actorId);
    });
  }

  return {
    begin,
    finish,
    issueWebSession: (actorId: string) => issueSession(db, actorId),
    createHandoff,
    redeem,
    secure: settings.origin.protocol === "https:",
    cookieSecret: settings.clientSecret,
  };
}

export function hubStatus(env: NodeJS.ProcessEnv) {
  const missing = ["OIDC_ISSUER", "OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET", "APP_ORIGIN"].filter(
    (name) => !env[name],
  );
  return missing.length ? "✗ Hub sign-in missing " + missing.join(", ") : "✓ Hub sign-in";
}
