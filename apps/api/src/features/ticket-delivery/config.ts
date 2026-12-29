import { createMail } from "@chalmers-choir/mail";

/** Leave the queue untouched until both delivery and a reply address are available. */
export function readTicketMailConfig(env: NodeJS.ProcessEnv) {
  const mail = createMail({ env });
  const supportEmail = env.TICKET_SUPPORT_EMAIL?.trim();
  if (!mail.enabled || !supportEmail) return null;
  return { supportEmail, send: mail.send, verify: mail.verify };
}
