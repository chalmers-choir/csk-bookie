import * as oidc from "openid-client";
import type { HubConfig } from "@chalmers-choir/auth";
import { createHubDiscovery } from "./hub-sign-in";

/** A cached token is replaced this long before it expires, or halfway for a short-lived one. */
const renewBeforeMs = 60 * 1000;
/** How long to reuse a token when CSK Hub doesn't say when it expires. */
const unstatedLifetimeMs = 60 * 1000;

function reuseFor(expiresIn: number | undefined) {
  if (expiresIn === undefined) return unstatedLifetimeMs;
  const lifetimeMs = expiresIn * 1000;
  return lifetimeMs - Math.min(renewBeforeMs, lifetimeMs / 2);
}

export interface MachineTokenRequest {
  /** The `api:` scope the call needs. */
  scope: string;
  /** The API the token is for. CSK Hub sets it as the token's audience. */
  resource: string;
}

export interface MachineToken {
  get(): Promise<string>;
}

/**
 * An access token from CSK Hub's `client_credentials` grant for Bookie's own client, for calling
 * another CSK app (ADR 0002). The token is reused until shortly before it expires.
 */
export function createHubMachineToken(
  settings: HubConfig,
  request: MachineTokenRequest,
  { fetch, now = Date.now }: { fetch?: oidc.CustomFetch; now?: () => number } = {},
): MachineToken {
  const discover = createHubDiscovery(settings, fetch);
  let cached: { token: string; renewAt: number } | undefined;

  return {
    async get() {
      if (cached && now() < cached.renewAt) return cached.token;
      const response = await oidc.clientCredentialsGrant(await discover(), {
        scope: request.scope,
        resource: request.resource,
      });
      cached = { token: response.access_token, renewAt: now() + reuseFor(response.expires_in) };
      return cached.token;
    },
  };
}
