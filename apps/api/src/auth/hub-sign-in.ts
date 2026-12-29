import {
  applicationAuth,
  createHubDiscovery as sharedDiscovery,
  sessionToken,
  type HubConfig,
  type HubIdentity,
  type LoginTransaction,
} from "@chalmers-choir/auth";
import { fetchWithRequestId } from "@chalmers-choir/logging";
import { applicationRuntime, type ApplicationRuntime } from "@chalmers-choir/runtime";
import { and, eq, gt, lte } from "drizzle-orm";
import * as oidc from "openid-client";
import type { Database, Transaction } from "~/db/client";
import { hasBookieOrganizerRole } from "./bookie-roles";
import { hubCallbackPath } from "./hub-contracts";
import { log } from "~/log";
import { credentialDigest, issueStaffSession, organizerSessionLifetimeMs } from "./sessions";
import { hubSignInCodes, staffActors } from "./tables";
import { staffSessionStore } from "./session-store";

const handoffMs = 90 * 1000;

export function readBookieAuth(
  env: NodeJS.ProcessEnv,
  runtime: ApplicationRuntime = applicationRuntime("csk-bookie", env),
) {
  return applicationAuth(runtime, env, {
    hub: "optional",
    local: { hub: "optional" },
    sessionLifetimeMs: organizerSessionLifetimeMs,
  });
}

type EnabledAuth = Extract<ReturnType<typeof readBookieAuth>, { config: HubConfig }>;

/** Shared verified provider discovery, also used for Bookie's machine token flow. */
export function createHubDiscovery(
  settings: HubConfig,
  fetchHub = fetchWithRequestId as oidc.CustomFetch,
) {
  return sharedDiscovery(settings, fetchHub);
}

export function createHubSignIn(
  db: Database,
  auth: EnabledAuth,
  fetchHub = fetchWithRequestId as oidc.CustomFetch,
) {
  const { cookies } = auth;
  const hub = auth.signIn({
    callbackPath: hubCallbackPath,
    fetchHub,
    consumeLogin: staffSessionStore(db).consumeLogin,
  });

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
    return { actorId: actor.id, identity };
  }

  type Organizer = { actorId: string; identity: HubIdentity };
  async function issueSession(
    connection: Database | Transaction,
    { actorId, identity }: Organizer,
  ) {
    const expiresAt = new Date(Date.now() + auth.sessionLifetimeMs);
    const token = await issueStaffSession(connection, {
      actorId,
      grantId: null,
      expiresAt,
      identity,
    });
    log.audit("auth.signed_in", { method: "hub", actorId });
    return { token, expiresAt };
  }

  async function createHandoff({ actorId, identity }: Organizer, challenge: string) {
    const code = sessionToken();
    const now = new Date();
    await db.transaction(async (tx) => {
      await tx.delete(hubSignInCodes).where(lte(hubSignInCodes.expiresAt, now));
      await tx.insert(hubSignInCodes).values({
        digest: credentialDigest(code),
        actorId,
        challenge,
        sid: identity.sid ?? null,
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
        .returning({ actorId: hubSignInCodes.actorId, sid: hubSignInCodes.sid });
      if (!handoff) return null;
      // The actor holds the verified issuer and subject from the callback; keep the
      // provider's session id on the one-time code until native redemption.
      const [actor] = await tx
        .select({
          issuer: staffActors.providerIssuer,
          subject: staffActors.providerSubject,
        })
        .from(staffActors)
        .where(eq(staffActors.id, handoff.actorId));
      if (!actor) return null;
      return issueSession(tx, {
        actorId: handoff.actorId,
        identity: { ...actor, ...(handoff.sid ? { sid: handoff.sid } : {}) },
      });
    });
  }

  return {
    begin: hub.begin,
    finish,
    issueWebSession: (organizer: Organizer) => issueSession(db, organizer),
    createHandoff,
    redeem,
    secure: auth.origin.protocol === "https:",
    cookies,
  };
}
