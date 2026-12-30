import { createServiceClient } from "@chalmers-choir/api";
import { applicationRuntime } from "@chalmers-choir/runtime";
import { fetchWithRequestId } from "@chalmers-choir/logging";
import { log } from "~/log";

/** The CSK Hub scope that lets Bookie ask the Choir website to revalidate its concerts. */
export const websiteRevalidateScope = "api:website.revalidate";

// Website uses canonical trailing-slash URLs; the shared client never follows redirects.
const receiverPath = "/api/revalidate/concerts/";
const requestTimeoutMs = 10 * 1000;

/** Revalidation uses the common Hub issuer and its own service-only credential pair. */
export function readWebsiteConfig(env: NodeJS.ProcessEnv) {
  const { CHOIR_WEBSITE_URL, OIDC_ISSUER, API_CLIENT_ID, API_CLIENT_SECRET } = env;
  if (!CHOIR_WEBSITE_URL) return undefined;
  const url = URL.parse(CHOIR_WEBSITE_URL);
  if (!url || url.protocol !== "https:" || url.href !== `${url.origin}/`)
    throw new Error("CHOIR_WEBSITE_URL must be an HTTPS origin without a path");

  if (!OIDC_ISSUER || !API_CLIENT_ID?.trim() || !API_CLIENT_SECRET?.trim()) return undefined;
  if (API_CLIENT_ID.trim() !== API_CLIENT_ID || API_CLIENT_SECRET.trim() !== API_CLIENT_SECRET)
    throw new Error("Invalid Service Client credentials");
  if (env.NODE_ENV === "production") {
    // Use our runtime's canonical tier-to-origin contract, not a second hostname table.
    applicationRuntime("chalmers-sangkor", { ...env, APP_ORIGIN: url.origin });
    const issuer = URL.parse(OIDC_ISSUER);
    if (!issuer || OIDC_ISSUER !== `${issuer.origin}/api/auth`)
      throw new Error("Invalid OIDC_ISSUER");
    applicationRuntime("csk-hub", { ...env, APP_ORIGIN: issuer.origin });
  }
  if (API_CLIENT_ID === env.OIDC_CLIENT_ID || API_CLIENT_SECRET === env.OIDC_CLIENT_SECRET)
    throw new Error("Website revalidation requires separate Service Client credentials");
  return {
    issuer: OIDC_ISSUER,
    resource: url.origin,
    scope: websiteRevalidateScope,
    clientId: API_CLIENT_ID,
    clientSecret: API_CLIENT_SECRET,
  };
}

export type WebsiteConfig = NonNullable<ReturnType<typeof readWebsiteConfig>>;

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Notify after an Organizer change commits. Use the shared token client and keep failures outside
 * the Organizer request. The website's own cache expires if all attempts fail.
 */
export function createWebsiteRevalidation(
  website: WebsiteConfig,
  {
    fetch = fetchWithRequestId,
    schedule = (task) => void task,
    retryDelaysMs = [1000, 5000],
  }: {
    fetch?: (url: string, init: RequestInit) => Promise<Response>;
    schedule?: (task: Promise<unknown>) => void;
    retryDelaysMs?: number[];
  } = {},
) {
  const client = createServiceClient(website, { fetch });

  async function revalidate() {
    for (let attempt = 0; ; attempt++) {
      let status: number | undefined;
      try {
        const response = await client.request(receiverPath, {
          method: "POST",
          signal: AbortSignal.timeout(requestTimeoutMs),
        });
        if (response.status === 204) return;
        status = response.status;
        void response.body?.cancel().catch(() => {});
      } catch {
        // OAuth/transport errors can contain private provider details; log only safe categories.
      }
      // Only an explicit server-side failure can be retried: revalidation is idempotent.
      // The shared client does not retry. Auth/config errors and ambiguous token acquisition
      // failures are not retried here; a later committed change can make a fresh call.
      const delay = retryDelaysMs[attempt];
      if (status !== undefined && status >= 500 && delay !== undefined) {
        await wait(delay);
        continue;
      }
      log.error("website.revalidation_failed", {
        reason: status === undefined ? "request_failed" : "unexpected_status",
        ...(status === undefined ? {} : { status }),
      });
      return;
    }
  }

  return {
    notify() {
      schedule(revalidate());
    },
  };
}

export type WebsiteRevalidation = ReturnType<typeof createWebsiteRevalidation>;
