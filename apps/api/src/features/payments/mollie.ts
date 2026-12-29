import { Client, type HTTPClient } from "mollie-api-typescript";

type Amount = { currency: string; value: string };

export interface CheckoutPayment {
  id: string;
  mode: string;
  status: string;
  amount: Amount;
  metadata?: unknown;
  amountRefunded?: Amount | undefined;
  amountChargedBack?: Amount | undefined;
}

export interface ProviderRefund {
  id: string;
  status: string;
  amount: Amount;
  metadata?: unknown;
}

/** Mollie formats amounts as decimal strings such as "270.00". */
export function toMinor(amount: Amount | undefined) {
  if (!amount) return 0;
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(amount.value);
  if (!match) throw new Error("Unexpected Mollie amount");
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

export function toAmount(minor: number, currency: string): Amount {
  return { value: (minor / 100).toFixed(2), currency };
}

/** Mollie refused the request itself, as opposed to a network or server failure worth retrying. */
export function isProviderRejection(error: unknown) {
  const status = (error as { statusCode?: unknown } | null)?.statusCode;
  return typeof status === "number" && status >= 400 && status < 500 && status !== 429;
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
  /** `refundId` is Bookie's refund row: Mollie's idempotency key and the refund's metadata. */
  refund(input: { paymentId: string; refundId: string; amount: Amount }): Promise<ProviderRefund>;
  listRefunds(paymentId: string): Promise<ProviderRefund[]>;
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

  if (liveKey && !liveKey.startsWith("live_"))
    throw new Error("MOLLIE_LIVE_API_KEY must be a Mollie live key");
  if (liveKey && (env.ENVIRONMENT !== "production" || env.NODE_ENV !== "production"))
    throw new Error(
      "MOLLIE_LIVE_API_KEY is only allowed when ENVIRONMENT and NODE_ENV are production",
    );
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

export type MollieConfig = NonNullable<ReturnType<typeof readMollieConfig>>;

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
    refund: ({ paymentId, refundId, amount }) =>
      client.refunds.create({
        paymentId,
        idempotencyKey: refundId,
        refundRequest: { amount, metadata: refundId, description: `CSK Bookie refund ${refundId}` },
      }),
    async listRefunds(paymentId) {
      const found: ProviderRefund[] = [];
      for await (const page of await client.refunds.list({ paymentId, limit: 250 })) {
        found.push(...page.result.embedded.refunds);
      }
      return found;
    },
  };
}
