import { MailError } from "@chalmers-choir/mail";
import {
  answers,
  CheckError,
  createCheckRunner,
  type Check,
  type ObservedCheckResult,
} from "@chalmers-choir/maintenance/checks";
import type { HubConfig } from "@chalmers-choir/auth";
import type { MollieConfig } from "./features/payments/mollie";
import type { WebsiteConfig } from "./features/website/revalidation";

const reuseMs = 15_000;
const mailFailureRetryMs = 5 * 60_000;

/** A failed SMTP login must not be retried at the pace of the Ops dashboard.
 * Keep the original failure for the existing five-minute retry interval, including timeouts.
 * The shared runner still owns successful reuse and single-flight work. */
export function protectMailVerification(
  verifyMail?: () => Promise<void>,
  clock = { now: Date.now, monotonic: () => performance.now() },
) {
  let failure:
    | { error: unknown; checkedAt: string; durationMs: number; retryAt: number }
    | undefined;
  const rememberFailure = (error: unknown, startedAt: number) => {
    failure = {
      error,
      checkedAt: new Date(clock.now()).toISOString(),
      durationMs: Math.round(clock.monotonic() - startedAt),
      retryAt: clock.monotonic() + mailFailureRetryMs,
    };
  };

  return {
    verify:
      verifyMail &&
      (async (signal: AbortSignal) => {
        if (failure && clock.monotonic() < failure.retryAt) throw failure.error;
        failure = undefined;
        const startedAt = clock.monotonic();
        const rememberTimeout = () => rememberFailure(new CheckError("timeout"), startedAt);
        signal.addEventListener("abort", rememberTimeout, { once: true });
        try {
          await verifyMail();
        } catch (error) {
          if (!signal.aborted) rememberFailure(error, startedAt);
          throw error;
        } finally {
          signal.removeEventListener("abort", rememberTimeout);
        }
      }),
    // A cached failure is an earlier observation, not a newly attempted SMTP login.
    preserveFailureObservation: (observations: ObservedCheckResult[]) =>
      observations.map((result) =>
        result.feature === "email" && result.state === "failed" && failure
          ? { ...result, checkedAt: failure.checkedAt, durationMs: failure.durationMs }
          : result,
      ),
  };
}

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
    { feature: "database", run: database, reuseMs },
    ...(images ? [{ feature: "images", run: images, reuseMs }] : []),
    // Through the proxy and the web container, as a visitor would.
    {
      feature: "public-address",
      reuseMs,
      run: origin ? answers(new URL("/api/health", origin)) : undefined,
    },
    {
      feature: "hub-sign-in",
      reuseMs,
      run: hub && answers(`${hub.expectedIssuer}/.well-known/openid-configuration`),
    },
    {
      feature: "email",
      timeoutMs: 20_000,
      // Signing in to the mail server too often can get the account blocked.
      reuseMs: 30 * 60_000,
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
      reuseMs,
      run: mollieKey
        ? answers("https://api.mollie.com/v2/methods", {
            headers: { authorization: `Bearer ${mollieKey}` },
          })
        : undefined,
    },
    {
      feature: "website",
      run: website && answers(new URL("/api/health", website.resource)),
      reuseMs,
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
      reason: "http_4xx";
    };

/** No periodic work: Ops requests observations through this reader. Concurrent callers share
 * one response so a later website probe cannot change the classification of an earlier one. */
export function createFeatureReader(
  checks: readonly Check[],
  {
    production,
    preserveMailObservation = (results) => results,
  }: {
    production: boolean;
    preserveMailObservation?: (results: ObservedCheckResult[]) => ObservedCheckResult[];
  },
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
      .then(preserveMailObservation)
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
