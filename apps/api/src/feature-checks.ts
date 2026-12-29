import { answers, type Check } from "@chalmers-choir/maintenance/checks";
import type { HubConfig } from "@chalmers-choir/auth";
import type { MollieConfig } from "./features/payments/mollie";
import { verifySmtp, type SmtpSettings } from "./features/ticket-delivery/mail-transport";
import type { WebsiteConfig } from "./features/website/revalidation";

/**
 * Whether Bookie can use what its features need, for the health page in Grafana. Never sends an
 * email or creates a payment. A feature without its settings is reported as turned off.
 */
export function createFeatureChecks({
  database,
  images,
  origin,
  hub,
  mail,
  mollie,
  website,
}: {
  database: () => PromiseLike<unknown>;
  images?: () => Promise<void>;
  origin?: string;
  hub?: HubConfig;
  mail?: SmtpSettings | null;
  mollie?: MollieConfig;
  website?: WebsiteConfig;
}): Check[] {
  const mollieKey = mollie?.liveKey ?? mollie?.testKey;
  return [
    { feature: "database", run: database },
    ...(images ? [{ feature: "images", run: images }] : []),
    // Through the proxy and the web container, as a visitor would.
    {
      feature: "public-address",
      run: origin ? answers(new URL("/api/health", origin)) : undefined,
    },
    {
      feature: "hub-sign-in",
      run: hub && answers(`${hub.expectedIssuer}/.well-known/openid-configuration`),
    },
    {
      feature: "email",
      timeoutMs: 20_000,
      // Signing in to the mail server too often can get the account blocked.
      reuseMs: 30 * 60_000,
      run: mail ? () => verifySmtp(mail) : undefined,
    },
    {
      feature: "payments",
      run: mollieKey
        ? answers("https://api.mollie.com/v2/methods", {
            headers: { authorization: `Bearer ${mollieKey}` },
          })
        : undefined,
    },
    { feature: "website", run: website && answers(new URL("/api/health", website.resource)) },
  ];
}
