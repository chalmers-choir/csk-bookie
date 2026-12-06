import type { TicketMailSettings } from "./email";

/**
 * Read the Ticket mail settings. Without `SMTP_SERVER` the API queues deliveries but sends nothing,
 * so a later start with mail configured sends the backlog.
 */
export function readTicketMailConfig(
  env: Record<string, string | undefined>,
):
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
  if (!smtpHost) {
    if (smtpUser || smtpPassword || smtpPortValue) {
      throw new Error("SMTP_SERVER is required when other SMTP settings are provided");
    }
    return null;
  }
  const smtpPort = Number(smtpPortValue);
  if (!smtpPortValue || !Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535) {
    throw new Error("SMTP_PORT must be an integer from 1 to 65535");
  }
  if (Boolean(smtpUser) !== Boolean(smtpPassword)) {
    throw new Error("SMTP_USERNAME and SMTP_PASSWORD must be provided together");
  }
  const from = env.TICKET_MAIL_FROM?.trim();
  const supportEmail = env.TICKET_SUPPORT_EMAIL?.trim();
  if (!from || !supportEmail) {
    throw new Error("TICKET_MAIL_FROM and TICKET_SUPPORT_EMAIL are required with SMTP_SERVER");
  }
  return { smtpHost, smtpPort, smtpUser, smtpPassword, from, supportEmail };
}
