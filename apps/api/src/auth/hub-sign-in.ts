import {
  createAuthCookies,
  createHubDiscovery as sharedDiscovery,
  createHubSignIn as sharedSignIn,
  sessionToken,
  type HubConfig,
  type LoginTransaction,
} from "@chalmers-choir/auth";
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

export { readHubConfig, type HubConfig } from "@chalmers-choir/auth";

/** Shared verified provider discovery, also used for Bookie's machine token flow. */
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
  const hub = sharedSignIn(settings, { callbackPath: hubCallbackPath, fetchHub });

  async function finish(search: string, transaction: LoginTransaction) {
    const { identity, profile } = await hub.finish(search, transaction);
    if (!profile || !hasBookieOrganizerRole(profile)) return null;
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
    return actor.id;
  }

  async function issueSession(connection: Database | Transaction, actorId: string) {
    const expiresAt = new Date(Date.now() + organizerSessionLifetimeMs);
    const token = await issueStaffSession(connection, { actorId, grantId: null, expiresAt });
    log.audit("auth.signed_in", { method: "hub", actorId });
    return { token, expiresAt };
  }

  async function createHandoff(actorId: string, challenge: string) {
    const code = sessionToken();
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
    begin: hub.begin,
    finish,
    issueWebSession: (actorId: string) => issueSession(db, actorId),
    createHandoff,
    redeem,
    secure: settings.origin.protocol === "https:",
    cookies,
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
