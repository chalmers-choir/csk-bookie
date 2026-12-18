import type { TicketMailSettings } from "./email";

/**
 * Read the Ticket mail settings. While a setting is missing the API queues deliveries but sends
 * nothing, so a later start with mail configured sends the backlog. A setting that is present but
 * invalid stops the API.
 */
export function readTicketMailConfig(env: Record<string, string | undefined>):
  | (TicketMailSettings & {
      smtpHost: string;
      smtpPort: number;
      smtpUser?: string;
      smtpPassword?: string;
    })
  | null {
  const smtpHost = env.SMTP_SERVER?.trim();
  const smtpUser = env.SMTP_USERNAME?.trim();
  const smtpPassword = env.SMTP_PASSWORD?.trim();
  const smtpPortValue = env.SMTP_PORT?.trim();
  const from = env.TICKET_MAIL_FROM?.trim();
  const supportEmail = env.TICKET_SUPPORT_EMAIL?.trim();

  const missing = [
    !smtpHost && "SMTP_SERVER",
    !smtpPortValue && "SMTP_PORT",
    smtpPassword && !smtpUser && "SMTP_USERNAME",
    smtpUser && !smtpPassword && "SMTP_PASSWORD",
    !from && "TICKET_MAIL_FROM",
    !supportEmail && "TICKET_SUPPORT_EMAIL",
  ].filter(Boolean);
  if (!smtpHost || !smtpPortValue || !from || !supportEmail || missing.length) {
    console.warn(
      `Ticket mail is off: ${missing.join(", ")} not set. Deliveries stay queued until mail is configured.`,
    );
    return null;
  }

  const smtpPort = Number(smtpPortValue);
  if (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535) {
    throw new Error("SMTP_PORT must be an integer from 1 to 65535");
  }
  return { smtpHost, smtpPort, smtpUser, smtpPassword, from, supportEmail };
}
