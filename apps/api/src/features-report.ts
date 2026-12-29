import { ticketMailStatus } from "./features/ticket-delivery/config";

export function featureReport(
  env: NodeJS.ProcessEnv,
  { web, images, hub, website }: { web: boolean; images: boolean; hub: string; website: boolean },
) {
  function checkout(label: string, key: string) {
    const missing = [key, "MOLLIE_RETURN_ORIGIN", "MOLLIE_WEBHOOK_ORIGIN"].filter(
      (name) => !env[name]?.trim(),
    );
    return missing.length
      ? `✗ Mollie (${label}) missing ${missing.join(", ")}`
      : `✓ Mollie (${label})`;
  }
  return [
    "✓ Database",
    images ? "✓ Event images" : "✗ Event images missing Garage settings",
    web ? "✓ Public pages" : "✗ Public pages missing WEB_HTML_FILE",
    hub,
    !env.CHOIR_WEBSITE_URL
      ? "✗ Website revalidation missing CHOIR_WEBSITE_URL"
      : website
        ? "✓ Website revalidation"
        : "✗ Website revalidation needs Hub sign-in",
    ticketMailStatus(env),
    checkout("test", "MOLLIE_TEST_API_KEY"),
    checkout("live", "MOLLIE_LIVE_API_KEY"),
  ];
}
