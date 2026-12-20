import { Client, type HTTPClient } from "mollie-api-typescript";

export interface CheckoutPayment {
  id: string;
  mode: string;
  status: string;
  amount: { currency: string; value: string };
  metadata?: unknown;
}

export interface CheckoutProvider {
  create(input: {
    checkoutId: string;
    amount: CheckoutPayment["amount"];
    locale: "sv_SE" | "en_US";
    redirectUrl: string;
    webhookUrl: string;
  }): Promise<CheckoutPayment & { checkoutUrl: string | null }>;
  get(id: string): Promise<CheckoutPayment>;
}

function readOrigin(value: string | undefined, name: string) {
  const url = value && URL.parse(value);
  if (!url || !["http:", "https:"].includes(url.protocol) || url.href !== url.origin + "/") {
    throw new Error(`${name} must be an HTTP(S) origin`);
  }
  return url.origin;
}

export function readMollieConfig(env: NodeJS.ProcessEnv) {
  const liveKey = env.MOLLIE_LIVE_API_KEY?.trim();
  const testKey = env.MOLLIE_TEST_API_KEY?.trim();

  if (liveKey && (!liveKey.startsWith("live_") || env.NODE_ENV === "development"))
    throw new Error("Live checkout requires a live key outside development");
  if (testKey && !testKey.startsWith("test_"))
    throw new Error("MOLLIE_TEST_API_KEY must be a Mollie test key");

  const returnOrigin =
    env.MOLLIE_RETURN_ORIGIN && readOrigin(env.MOLLIE_RETURN_ORIGIN, "MOLLIE_RETURN_ORIGIN");
  const webhookOrigin =
    env.MOLLIE_WEBHOOK_ORIGIN && readOrigin(env.MOLLIE_WEBHOOK_ORIGIN, "MOLLIE_WEBHOOK_ORIGIN");
  if (webhookOrigin && !webhookOrigin.startsWith("https://"))
    throw new Error("MOLLIE_WEBHOOK_ORIGIN must use HTTPS");

  if (liveKey && returnOrigin && !returnOrigin.startsWith("https://"))
    throw new Error("Live checkout requires HTTPS");
  if ((!liveKey && !testKey) || !returnOrigin || !webhookOrigin) return;
  return { liveKey, testKey, returnOrigin, webhookOrigin };
}

export function createMollieProvider(apiKey: string, httpClient?: HTTPClient): CheckoutProvider {
  const client = new Client({ security: { apiKey }, httpClient });

  return {
    async create({ checkoutId, amount, locale, redirectUrl, webhookUrl }) {
      const payment = await client.payments.create({
        idempotencyKey: checkoutId,
        paymentRequest: {
          amount,
          locale,
          redirectUrl,
          webhookUrl,
          description: `CSK Bookie ${apiKey.startsWith("test_") ? "demo" : "tickets"} ${checkoutId}`,
          metadata: checkoutId,
        },
      });
      return { ...payment, checkoutUrl: payment.links.checkout?.href ?? null };
    },
    get: (paymentId) => client.payments.get({ paymentId }),
  };
}
