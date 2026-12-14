import * as oidc from "openid-client";
import { createHubDiscovery, type HubConfig } from "./hub-sign-in";

/** A cached token is replaced this long before it expires. */
const renewBeforeMs = 60 * 1000;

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
      const lifetimeMs = (response.expires_in ?? 0) * 1000;
      cached = { token: response.access_token, renewAt: now() + lifetimeMs - renewBeforeMs };
      return cached.token;
    },
  };
}
