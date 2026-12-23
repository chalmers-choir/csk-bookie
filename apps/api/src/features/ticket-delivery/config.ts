import type { TicketMailSettings } from "./email";

/**
 * Read the Ticket mail settings. While a setting is missing the API queues deliveries but sends
 * nothing, so a later start with mail configured sends the backlog. A setting that is present but
 * invalid stops the API.
 *
 * `EMAIL_MODE=log`, the default, also keeps deliveries queued, so that a stack missing the setting
 * delays Tickets instead of losing them.
 */
export function readTicketMailConfig(env: Record<string, string | undefined>):
  | (TicketMailSettings & {
      smtpHost: string;
      smtpPort: number;
      smtpUser?: string;
      smtpPassword?: string;
    })
  | null {
  const smtpHost = env.SMTP_HOST?.trim();
  const smtpUser = env.SMTP_USERNAME?.trim();
  const smtpPassword = env.SMTP_PASSWORD?.trim();
  const smtpPortValue = env.SMTP_PORT?.trim();
  const from = env.SMTP_FROM?.trim();
  const supportEmail = env.TICKET_SUPPORT_EMAIL?.trim();

  const mode = env.EMAIL_MODE?.trim() || "log";
  if (mode !== "log" && mode !== "smtp") throw new Error("EMAIL_MODE must be log or smtp");

  const smtpPort = Number(smtpPortValue);
  if (smtpPortValue && (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535)) {
    throw new Error("SMTP_PORT must be an integer from 1 to 65535");
  }
  if (
    mode === "log" ||
    !smtpHost ||
    !smtpPortValue ||
    !from ||
    !supportEmail ||
    Boolean(smtpUser) !== Boolean(smtpPassword)
  )
    return null;
  return { smtpHost, smtpPort, smtpUser, smtpPassword, from, supportEmail };
}

export function ticketMailStatus(env: NodeJS.ProcessEnv) {
  if ((env.EMAIL_MODE?.trim() || "log") === "log")
    return "✗ Ticket mail off because EMAIL_MODE is log (deliveries queue)";
  const keys = ["SMTP_HOST", "SMTP_PORT", "SMTP_FROM", "TICKET_SUPPORT_EMAIL"];
  if (env.SMTP_USERNAME?.trim() || env.SMTP_PASSWORD?.trim())
    keys.push("SMTP_USERNAME", "SMTP_PASSWORD");
  const missing = keys.filter((name) => !env[name]?.trim());
  return missing.length
    ? "✗ Ticket mail missing " + missing.join(", ") + " (deliveries queue)"
    : "✓ Ticket mail";
}
