import {
  emailCopy,
  formatEventStart,
  paymentSummary,
  type TicketDeliveryContent,
  ticketCopy,
} from "./copy";
import { renderTicketPdf } from "./ticket-pdf";
import type { createWalletPassSigner } from "./wallet-pass";

export interface TicketMailSettings {
  from: string;
  supportEmail: string;
  signWalletPass?: ReturnType<typeof createWalletPassSigner>;
}

export interface TicketEmail {
  from: string;
  replyTo: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  attachments: {
    filename: string;
    content: Uint8Array;
    contentType: "application/pdf" | "application/vnd.apple.pkpass";
  }[];
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Compose one email with each Ticket as a PDF and, when configured, a Wallet pass. */
export async function composeTicketEmail(
  content: TicketDeliveryContent,
  settings: TicketMailSettings,
): Promise<TicketEmail> {
  const copy = emailCopy(content.locale);
  const tickets = ticketCopy(content.locale);
  const { event, booking, recipient } = content;
  const count = content.tickets.length;
  const details: [string, string][] = [
    [copy.event, event.title],
    [tickets.when, formatEventStart(content)],
    [tickets.where, event.venue],
    [tickets.reference, booking.reference],
    [copy.quantity, String(count)],
    [tickets.payment, paymentSummary(content)],
  ];
  const paragraphs = {
    greeting: copy.greeting(recipient.name),
    intro: copy.intro(event.title),
    attachments: copy.attachments,
    wallet: settings.signWalletPass ? copy.wallet : "",
    help: copy.help(settings.supportEmail),
  };

  const text = [
    paragraphs.greeting,
    paragraphs.intro,
    event.description,
    details.map(([label, value]) => `${label}: ${value}`).join("\n"),
    paragraphs.attachments,
    paragraphs.wallet,
    paragraphs.help,
  ]
    .filter(Boolean)
    .join("\n\n");

  const paragraph = (value: string) => `<p>${escapeHtml(value).replaceAll("\n", "<br>")}</p>`;
  const html = [
    `<!doctype html><html lang="${content.locale}"><body style="font-family:Helvetica,Arial,sans-serif;color:#1a1a1f;line-height:1.5">`,
    paragraph(paragraphs.greeting),
    paragraph(paragraphs.intro),
    event.description ? paragraph(event.description) : "",
    '<table role="presentation" style="border-collapse:collapse">',
    ...details.map(
      ([label, value]) =>
        `<tr><th scope="row" style="text-align:left;padding:2px 16px 2px 0">${escapeHtml(label)}</th><td style="padding:2px 0">${escapeHtml(value)}</td></tr>`,
    ),
    "</table>",
    paragraph(paragraphs.attachments),
    paragraphs.wallet ? paragraph(paragraphs.wallet) : "",
    paragraph(paragraphs.help),
    "</body></html>",
  ].join("");

  const attachmentsByTicket = await Promise.all(
    content.tickets.map(async (ticket) => {
      const stem = tickets.fileStem(ticket.number, count, booking.reference);
      const attachments: TicketEmail["attachments"] = [
        {
          filename: `${stem}.pdf`,
          content: await renderTicketPdf(content, ticket, settings.supportEmail),
          contentType: "application/pdf",
        },
      ];
      if (settings.signWalletPass) {
        attachments.push({
          filename: `${stem}.pkpass`,
          content: settings.signWalletPass(content, ticket),
          contentType: "application/vnd.apple.pkpass",
        });
      }
      return attachments;
    }),
  );

  return {
    from: settings.from,
    replyTo: settings.supportEmail,
    to: recipient.email,
    subject: copy.subject(event.title),
    text,
    html,
    attachments: attachmentsByTicket.flat(),
  };
}
