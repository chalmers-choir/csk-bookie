import type { LogFields } from "@chalmers-choir/logging";
import nodemailer from "nodemailer";
import type { TicketEmail } from "./email";
import type { TicketDeliveryErrorCategory } from "./tables";

/**
 * A delivery attempt failed. Only the category and retry decision are stored or exposed. `details`
 * are for the log, so they must not hold the mail server's reply, which can repeat the address.
 */
export class TicketDeliveryError extends Error {
  constructor(
    readonly category: TicketDeliveryErrorCategory,
    readonly transient: boolean,
    readonly details: LogFields = {},
  ) {
    super(`Ticket delivery failed: ${category}`);
    this.name = "TicketDeliveryError";
  }
}

/** Resolve when the mail service accepts the message for the recipient; reject otherwise. */
export type SendTicketEmail = (email: TicketEmail) => Promise<void>;

interface SmtpFailure {
  code?: unknown;
  responseCode?: unknown;
  command?: unknown;
}

/** Map an SMTP client error to a sanitized category. 4xx replies and network faults are retried. */
export function classifySmtpError(error: unknown): TicketDeliveryError {
  if (error instanceof TicketDeliveryError) return error;
  const { code, responseCode, command } = (error ?? {}) as SmtpFailure;
  const details = { code, responseCode, command };
  if (typeof responseCode === "number") {
    if (responseCode >= 400 && responseCode < 500) {
      return new TicketDeliveryError("temporarily_rejected", true, details);
    }
    if (responseCode >= 500) {
      if (code === "EAUTH") return new TicketDeliveryError("authentication", false, details);
      if (code === "EENVELOPE" || command === "RCPT TO") {
        return new TicketDeliveryError("recipient_rejected", false, details);
      }
      return new TicketDeliveryError("message_rejected", false, details);
    }
  }
  switch (code) {
    case "EAUTH":
    case "ENOAUTH":
    case "EOAUTH2":
      return new TicketDeliveryError("authentication", false, details);
    case "ETIMEDOUT":
      return new TicketDeliveryError("timeout", true, details);
    case "ECONNECTION":
    case "ESOCKET":
    case "EDNS":
    case "ETLS":
    case "EPROTOCOL":
      return new TicketDeliveryError("connection", true, details);
    case "EENVELOPE":
      return new TicketDeliveryError("recipient_rejected", false, details);
    case "EMESSAGE":
      return new TicketDeliveryError("message_rejected", false, details);
    default:
      return new TicketDeliveryError("unknown", true, details);
  }
}

export interface SmtpSettings {
  smtpHost: string;
  smtpPort: number;
  smtpUser?: string;
  smtpPassword?: string;
}

function createTransport(settings: SmtpSettings) {
  return nodemailer.createTransport({
    host: settings.smtpHost,
    port: settings.smtpPort,
    secure: settings.smtpPort === 465,
    ...(settings.smtpUser && settings.smtpPassword
      ? { auth: { user: settings.smtpUser, pass: settings.smtpPassword } }
      : {}),
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
}

/** Connects and signs in to the mail server, without sending anything. */
export async function verifySmtp(settings: SmtpSettings) {
  const transport = createTransport(settings);
  try {
    await transport.verify();
  } finally {
    transport.close();
  }
}

/** Send through SMTP, such as the local Mailpit inbox or CSK-managed Gmail. */
export function createSmtpTicketEmailSender(settings: SmtpSettings): SendTicketEmail {
  const transport = createTransport(settings);
  return async (email) => {
    let info: { accepted: unknown[]; rejected: unknown[] };
    try {
      info = await transport.sendMail({
        ...email,
        attachments: email.attachments.map((attachment) => ({
          ...attachment,
          content: Buffer.from(attachment.content),
        })),
      });
    } catch (error) {
      throw classifySmtpError(error);
    }
    if (info.rejected.length > 0 || info.accepted.length === 0) {
      throw new TicketDeliveryError("recipient_rejected", false);
    }
  };
}
