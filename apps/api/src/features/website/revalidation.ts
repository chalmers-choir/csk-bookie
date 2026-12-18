import type { MachineToken } from "~/auth/hub-machine-token";
import { readHubConfig } from "~/auth/hub-sign-in";

/** The CSK Hub scope that lets Bookie ask the Choir website to revalidate its concerts. */
export const websiteRevalidateScope = "api:website.revalidate";

const receiverPath = "/api/revalidate/concerts";
const requestTimeoutMs = 10 * 1000;

/**
 * Where to tell the Choir website that its concerts changed. Undefined without
 * `CHOIR_WEBSITE_URL`, which turns the call off. The call needs Bookie's CSK Hub client, and is
 * off with a warning without one.
 */
export function readWebsiteConfig(env: NodeJS.ProcessEnv, hub: ReturnType<typeof readHubConfig>) {
  const { CHOIR_WEBSITE_URL } = env;
  if (!CHOIR_WEBSITE_URL) return undefined;
  const url = new URL(CHOIR_WEBSITE_URL);
  const localWebsite =
    env.NODE_ENV === "development" &&
    url.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !localWebsite) || url.href !== `${url.origin}/`) {
    throw new Error("CHOIR_WEBSITE_URL must be an HTTPS origin without a path");
  }
  if (!hub) {
    console.warn(
      "Website revalidation is off: CHOIR_WEBSITE_URL needs Hub sign-in (BOOKIE_HUB_*).",
    );
    return undefined;
  }
  return { receiver: new URL(receiverPath, url).href, resource: url.origin, hub };
}

export type WebsiteConfig = NonNullable<ReturnType<typeof readWebsiteConfig>>;

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Tells the Choir website to revalidate its concerts after a change it shows has committed. The
 * call is best effort: it runs outside the Organizer's request through `schedule`, retries a
 * few times and logs a final failure. The website's cache expires on its own if every try fails.
 */
export function createWebsiteRevalidation(
  website: WebsiteConfig,
  {
    token,
    fetch = globalThis.fetch,
    schedule = (task) => void task,
    retryDelaysMs = [1000, 5000],
  }: {
    token: MachineToken;
    fetch?: (url: string, init: RequestInit) => Promise<Response>;
    schedule?: (task: Promise<unknown>) => void;
    retryDelaysMs?: number[];
  },
) {
  async function call() {
    const response = await fetch(website.receiver, {
      method: "POST",
      headers: { authorization: `Bearer ${await token.get()}` },
      signal: AbortSignal.timeout(requestTimeoutMs),
    });
    if (!response.ok) throw new Error(`The Choir website answered ${response.status}`);
  }

  async function revalidate() {
    for (let attempt = 0; ; attempt++) {
      try {
        return await call();
      } catch (error) {
        const delay = retryDelaysMs[attempt];
        if (delay === undefined) {
          console.error(
            "Could not ask the Choir website to revalidate its concerts",
            error instanceof Error ? error.message : error,
          );
          return;
        }
        await wait(delay);
      }
    }
  }

  return {
    notify() {
      schedule(revalidate());
    },
  };
}

export type WebsiteRevalidation = ReturnType<typeof createWebsiteRevalidation>;
