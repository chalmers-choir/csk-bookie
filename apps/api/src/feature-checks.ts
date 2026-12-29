import { MailError } from "@chalmers-choir/mail";
import {
  answers,
  CheckError,
  checkReuseMs,
  createCheckRunner,
  smtpCheckPolicy,
  type Check,
  type ObservedCheckResult,
} from "@chalmers-choir/maintenance/checks";
import type { HubConfig } from "@chalmers-choir/auth";
import type { MollieConfig } from "./features/payments/mollie";
import type { WebsiteConfig } from "./features/website/revalidation";

/**
 * Whether Bookie can use what its features need, for the Ops feature-health API. Never sends an
 * email or creates a payment. A feature without its settings is reported as turned off.
 */
export function createFeatureChecks({
  database,
  images,
  origin,
  hub,
  verifyMail,
  mollie,
  website,
}: {
  database: () => PromiseLike<unknown>;
  images?: () => Promise<void>;
  origin?: string;
  hub?: HubConfig;
  verifyMail?: (signal: AbortSignal) => Promise<void>;
  mollie?: MollieConfig;
  website?: WebsiteConfig;
}): Check[] {
  const mollieKey = mollie?.liveKey ?? mollie?.testKey;
  return [
    { feature: "database", run: database, reuseMs: checkReuseMs },
    ...(images ? [{ feature: "images", run: images, reuseMs: checkReuseMs }] : []),
    // Through the proxy and the web container, as a visitor would.
    {
      feature: "public-address",
      reuseMs: checkReuseMs,
      run: origin ? answers(new URL("/api/health", origin)) : undefined,
    },
    {
      feature: "hub-sign-in",
      reuseMs: checkReuseMs,
      run: hub && answers(`${hub.expectedIssuer}/.well-known/openid-configuration`),
    },
    {
      feature: "email",
      timeoutMs: 20_000,
      ...smtpCheckPolicy,
      run:
        verifyMail &&
        (async (signal) => {
          try {
            await verifyMail(signal);
          } catch (error) {
            if (error instanceof MailError) throw new CheckError(error.category);
            throw error;
          }
        }),
    },
    {
      feature: "payments",
      reuseMs: checkReuseMs,
      run: mollieKey
        ? answers("https://api.mollie.com/v2/methods", {
            headers: { authorization: `Bearer ${mollieKey}` },
          })
        : undefined,
    },
    {
      feature: "website",
      run: website && answers(new URL("/api/health", website.resource)),
      reuseMs: checkReuseMs,
    },
  ];
}

/** Preserve the one safe, expected domain-cutover status without exposing provider details. */
export type FeatureObservation =
  | ObservedCheckResult
  | {
      feature: "website";
      state: "failed";
      checkedAt: string;
      durationMs: number;
      reuseMs?: number;
      reason: "http_4xx";
    };

/** No periodic work: Ops requests observations through this reader. Concurrent callers share
 * one response so a later website probe cannot change the classification of an earlier one. */
export function createFeatureReader(
  checks: readonly Check[],
  { production }: { production: boolean },
) {
  let websiteReturned4xx = false;
  const runner = createCheckRunner(
    checks.map((check) => {
      const run = check.run;
      if (!production || check.feature !== "website" || !run) return check;
      return {
        ...check,
        async run(signal: AbortSignal) {
          websiteReturned4xx = false;
          try {
            await run(signal);
          } catch (error) {
            websiteReturned4xx =
              !signal.aborted &&
              error instanceof CheckError &&
              /^http_4[0-9]{2}$/.test(error.reason);
            throw error;
          }
        },
      };
    }),
  );
  let pending: Promise<FeatureObservation[]> | undefined;
  return () =>
    (pending ??= runner()
      .then((results) =>
        results.map((result): FeatureObservation =>
          result.feature === "website" &&
          result.state === "failed" &&
          result.reason === "error" &&
          websiteReturned4xx
            ? { ...result, feature: "website", reason: "http_4xx" }
            : result,
        ),
      )
      .finally(() => {
        pending = undefined;
      }));
}
