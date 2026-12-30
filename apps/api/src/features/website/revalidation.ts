import type { createServiceClient } from "@chalmers-choir/api";
import { log } from "~/log";

/** The CSK Hub scope that lets Bookie ask the Choir website to revalidate its concerts. */
export const websiteRevalidateScope = "api:website.revalidate";

// Website uses canonical trailing-slash URLs; the shared client never follows redirects.
const receiverPath = "/api/revalidate/concerts/";
const requestTimeoutMs = 10 * 1000;

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Notify after an Organizer change commits. Use the shared token client and keep failures outside
 * the Organizer request. The website's own cache expires if all attempts fail.
 */
export function createWebsiteRevalidation(
  client: ReturnType<typeof createServiceClient>,
  {
    schedule = (task) => void task,
    retryDelaysMs = [1000, 5000],
  }: {
    schedule?: (task: Promise<unknown>) => void;
    retryDelaysMs?: number[];
  } = {},
) {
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
