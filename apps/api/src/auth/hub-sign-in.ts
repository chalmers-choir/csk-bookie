import { fetchWithRequestId } from "@chalmers-choir/logging";
import {
  createAuthCookies,
  createHubDiscovery as sharedDiscovery,
  createHubSignIn as sharedSignIn,
  remoteLogoutVerifier,
  sessionToken,
  type HubConfig,
  type HubIdentity,
  type LoginTransaction,
} from "@chalmers-choir/auth";
import { and, eq, gt, lte } from "drizzle-orm";
import * as oidc from "openid-client";
import type { Database, Transaction } from "~/db/client";
import { hasBookieOrganizerRole } from "./bookie-roles";
import { hubCallbackPath } from "./hub-contracts";
import { log } from "~/log";
import { credentialDigest, issueStaffSession, organizerSessionLifetimeMs } from "./sessions";
import { hubLoginTransactions, hubSignInCodes, staffActors } from "./tables";
import { hubIdentityRevoked, lockHub, revokeHubSessions } from "./hub-logout";

export { readHubConfig, type HubConfig } from "@chalmers-choir/auth";

const handoffMs = 90 * 1000;
type VerifiedOrganizer = { actorId: string; identity: HubIdentity; authenticatedAt: Date };

/** Share the provider's verified discovery with both the staff and machine token flows. */
export function createHubDiscovery(
  settings: HubConfig,
  fetchHub = fetchWithRequestId as oidc.CustomFetch,
) {
  return sharedDiscovery(settings, fetchHub);
}

export function createHubSignIn(
  db: Database,
  settings: HubConfig,
  fetchHub = fetchWithRequestId as oidc.CustomFetch,
) {
  const cookies = createAuthCookies({
    origin: settings.origin,
    cookieSecret: settings.cookieSecret,
    repository: "csk-bookie",
  });
  const hub = sharedSignIn(settings, {
    callbackPath: hubCallbackPath,
    fetchHub,
    async consumeLogin(digest, expiresAt) {
      return db.transaction(async (tx) => {
        await tx
          .delete(hubLoginTransactions)
          .where(lte(hubLoginTransactions.expiresAt, new Date()));
        const [consumed] = await tx
          .insert(hubLoginTransactions)
          .values({ digest, expiresAt: new Date(expiresAt) })
          .onConflictDoNothing()
          .returning({ digest: hubLoginTransactions.digest });
        return Boolean(consumed);
      });
    },
  });

  async function finish(
    search: string,
    transaction: LoginTransaction,
  ): Promise<VerifiedOrganizer | null> {
    const { identity, claims, profile } = await hub.finish(search, transaction);
    if (!profile || !hasBookieOrganizerRole(profile)) return null;
    if (typeof claims.iat !== "number" || !Number.isSafeInteger(claims.iat))
      throw Error("Missing Hub issuance claims");
    const authenticatedAt = new Date(claims.iat * 1000);
    const displayName = typeof profile.name === "string" ? profile.name.trim() || null : null;

    const [actor] = await db
      .insert(staffActors)
      .values({
        providerIssuer: identity.issuer,
        providerSubject: identity.subject,
        role: "organizer",
        displayName,
      })
      .onConflictDoUpdate({
        target: [staffActors.providerIssuer, staffActors.providerSubject],
        set: { displayName, role: "organizer" },
      })
      .returning({ id: staffActors.id });
    if (!actor) throw new Error("Could not save Hub staff identity");
    return { actorId: actor.id, identity, authenticatedAt };
  }

  // Existing four-hour privileges remain the maximum until Hub revocation is verified on DEV/staging.
  async function issueSession(connection: Transaction, organizer: VerifiedOrganizer) {
    if (
      await hubIdentityRevoked(connection, {
        ...organizer.identity,
        authenticatedAt: organizer.authenticatedAt,
      })
    )
      return null;
    const expiresAt = new Date(Date.now() + organizerSessionLifetimeMs);
    const token = await issueStaffSession(connection, {
      actorId: organizer.actorId,
      grantId: null,
      expiresAt,
      hubSessionId: organizer.identity.sid,
      hubAuthenticatedAt: organizer.authenticatedAt,
    });
    log.audit("auth.signed_in", { method: "hub" });
    return { token, expiresAt };
  }

  async function createHandoff(organizer: VerifiedOrganizer, challenge: string) {
    const code = sessionToken();
    const now = new Date();
    return db.transaction(async (tx) => {
      await lockHub(tx, organizer.identity.issuer);
      if (
        await hubIdentityRevoked(tx, {
          ...organizer.identity,
          authenticatedAt: organizer.authenticatedAt,
        })
      )
        return null;
      await tx.delete(hubSignInCodes).where(lte(hubSignInCodes.expiresAt, now));
      await tx.insert(hubSignInCodes).values({
        digest: credentialDigest(code),
        actorId: organizer.actorId,
        challenge,
        hubSessionId: organizer.identity.sid,
        hubAuthenticatedAt: organizer.authenticatedAt,
        expiresAt: new Date(now.getTime() + handoffMs),
      });
      return code;
    });
  }

  async function redeem(code: string, verifier: string) {
    const challenge = await oidc.calculatePKCECodeChallenge(verifier);
    return db.transaction(async (tx) => {
      await lockHub(tx, settings.expectedIssuer);
      const [handoff] = await tx
        .delete(hubSignInCodes)
        .where(
          and(
            eq(hubSignInCodes.digest, credentialDigest(code)),
            eq(hubSignInCodes.challenge, challenge),
            gt(hubSignInCodes.expiresAt, new Date()),
          ),
        )
        .returning({
          actorId: hubSignInCodes.actorId,
          sid: hubSignInCodes.hubSessionId,
          authenticatedAt: hubSignInCodes.hubAuthenticatedAt,
        });
      if (!handoff?.authenticatedAt) return null;
      const [actor] = await tx
        .select({ subject: staffActors.providerSubject })
        .from(staffActors)
        .where(
          and(
            eq(staffActors.id, handoff.actorId),
            eq(staffActors.providerIssuer, settings.expectedIssuer),
            eq(staffActors.role, "organizer"),
          ),
        );
      if (!actor) return null;
      return issueSession(tx, {
        actorId: handoff.actorId,
        authenticatedAt: handoff.authenticatedAt,
        identity: {
          issuer: settings.expectedIssuer,
          subject: actor.subject,
          ...(handoff.sid ? { sid: handoff.sid } : {}),
        },
      });
    });
  }

  let verifier: ReturnType<typeof remoteLogoutVerifier> | undefined;
  async function verifyLogout(token: string) {
    if (!verifier) {
      const metadata = (await hub.discover()).serverMetadata();
      if (!metadata.jwks_uri) throw Error("Missing Hub JWKS");
      verifier = remoteLogoutVerifier(
        settings,
        metadata.jwks_uri,
        metadata.id_token_signing_alg_values_supported ?? ["RS256"],
        fetchHub as typeof fetch,
      );
    }
    return verifier(token);
  }

  return {
    begin: hub.begin,
    finish,
    cookies,
    issueWebSession: (organizer: VerifiedOrganizer) =>
      db.transaction(async (tx) => {
        await lockHub(tx, organizer.identity.issuer);
        return issueSession(tx, organizer);
      }),
    createHandoff,
    redeem,
    verifyLogout,
    revoke: (event: Awaited<ReturnType<typeof verifyLogout>>) => revokeHubSessions(db, event),
    secure: settings.origin.protocol === "https:",
  };
}

export function hubStatus(env: NodeJS.ProcessEnv) {
  const missing = [
    "OIDC_ISSUER",
    "OIDC_CLIENT_ID",
    "OIDC_CLIENT_SECRET",
    "APP_ORIGIN",
    "COOKIE_SECRET",
  ].filter((name) => !env[name]);
  return missing.length ? "✗ Hub sign-in missing " + missing.join(", ") : "✓ Hub sign-in";
}
