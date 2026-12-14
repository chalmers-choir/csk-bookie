import {
  emailCopy,
  formatEventStart,
  formatLocation,
  formatMoney,
  isDueAtDoor,
  paymentSummary,
  type TicketDeliveryContent,
  ticketCopy,
} from "./copy";
import { renderTicketPdf } from "./ticket-pdf";

export interface TicketMailSettings {
  from: string;
  supportEmail: string;
}

export interface TicketEmail {
  from: string;
  replyTo: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  attachments: { filename: string; content: Uint8Array; contentType: "application/pdf" }[];
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Compose one email with every Ticket of the Booking attached as its own PDF. */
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
    [tickets.where, formatLocation(content)],
    [tickets.reference, booking.reference],
    [copy.quantity, String(count)],
    ...booking.lines.map(({ name, quantity, unitPriceMinor }): [string, string] => [
      name,
      `${quantity} × ${formatMoney(content, unitPriceMinor)}`,
    ]),
    [tickets.payment, paymentSummary(content)],
  ];
  const paragraphs = {
    greeting: copy.greeting(recipient.name),
    intro: copy.intro(event.title),
    attachments: copy.attachments,
    help: copy.help(settings.supportEmail),
  };

  const paymentNote = isDueAtDoor(content) ? event.paymentNote : null;

  const text = [
    paragraphs.greeting,
    paragraphs.intro,
    event.summary,
    details.map(([label, value]) => `${label}: ${value}`).join("\n"),
    paymentNote,
    paragraphs.attachments,
    paragraphs.help,
  ]
    .filter(Boolean)
    .join("\n\n");

  const paragraph = (value: string) => `<p>${escapeHtml(value).replaceAll("\n", "<br>")}</p>`;
  const html = [
    `<!doctype html><html lang="${content.locale}"><body style="font-family:Helvetica,Arial,sans-serif;color:#1a1a1f;line-height:1.5">`,
    paragraph(paragraphs.greeting),
    paragraph(paragraphs.intro),
    event.summary ? paragraph(event.summary) : "",
    '<table role="presentation" style="border-collapse:collapse">',
    ...details.map(
      ([label, value]) =>
        `<tr><th scope="row" style="text-align:left;padding:2px 16px 2px 0">${escapeHtml(label)}</th><td style="padding:2px 0">${escapeHtml(value)}</td></tr>`,
    ),
    "</table>",
    paymentNote ? paragraph(paymentNote) : "",
    paragraph(paragraphs.attachments),
    paragraph(paragraphs.help),
    "</body></html>",
  ].join("");

  const attachments = await Promise.all(
    content.tickets.map(async (ticket) => ({
      filename: tickets.fileName(ticket.number, count, booking.reference),
      content: await renderTicketPdf(content, ticket, settings.supportEmail),
      contentType: "application/pdf" as const,
    })),
  );

  return {
    from: settings.from,
    replyTo: settings.supportEmail,
    to: recipient.email,
    subject: copy.subject(event.title),
    text,
    html,
    attachments,
  };
}
