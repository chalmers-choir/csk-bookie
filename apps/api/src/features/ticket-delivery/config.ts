import type { TicketMailSettings } from "./email";

/**
 * Read the Ticket mail settings. Without `SMTP_URL` the API queues deliveries but sends nothing,
 * so a later start with mail configured sends the backlog.
 */
export function readTicketMailConfig(
  env: Record<string, string | undefined>,
): (TicketMailSettings & { smtpUrl: string }) | null {
  const smtpUrl = env.SMTP_URL?.trim();
  if (!smtpUrl) return null;
  const from = env.TICKET_MAIL_FROM?.trim();
  const supportEmail = env.TICKET_SUPPORT_EMAIL?.trim();
  if (!from || !supportEmail) {
    throw new Error("TICKET_MAIL_FROM and TICKET_SUPPORT_EMAIL are required with SMTP_URL");
  }
  return { smtpUrl, from, supportEmail };
}
