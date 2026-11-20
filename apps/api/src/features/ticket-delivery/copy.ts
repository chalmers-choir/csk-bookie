import { bookingTotalDue } from "~/features/bookings/price";

export type DeliveryLocale = "sv" | "en";

/** Everything a Ticket delivery displays, read from the stored Booking, Event and Tickets. */
export interface TicketDeliveryContent {
  locale: DeliveryLocale;
  recipient: { name: string; email: string };
  booking: { reference: string; unitPriceMinor: number; currency: string };
  event: { title: string; description: string; venue: string; startsAt: Date; timeZone: string };
  tickets: { id: string; number: number; scanCode: string }[];
}

const intlLocale = { sv: "sv-SE", en: "en-GB" } as const;

export function formatEventStart(content: TicketDeliveryContent) {
  return new Intl.DateTimeFormat(intlLocale[content.locale], {
    dateStyle: "full",
    timeStyle: "short",
    timeZone: content.event.timeZone,
  }).format(content.event.startsAt);
}

function formatMoney(content: TicketDeliveryContent, minor: number) {
  return new Intl.NumberFormat(intlLocale[content.locale], {
    style: "currency",
    currency: content.booking.currency,
  }).format(minor / 100);
}

/** The payment line shared by the email and each Ticket: one payment covers the whole party. */
export function paymentSummary(content: TicketDeliveryContent) {
  const { unitPriceMinor } = content.booking;
  const count = content.tickets.length;
  if (unitPriceMinor === 0) {
    return content.locale === "sv" ? "Fri entré" : "Free admission";
  }
  const total = formatMoney(content, bookingTotalDue(unitPriceMinor, count));
  return content.locale === "sv"
    ? `${total} betalas i entrén, en gång för hela sällskapet`
    : `${total} due at the door, paid once for the whole party`;
}

export function ticketCopy(locale: DeliveryLocale) {
  return locale === "sv"
    ? {
        ticketLabel: (number: number, count: number) => `Biljett ${number} av ${count}`,
        fileStem: (number: number, count: number, reference: string) =>
          `biljett-${number}-av-${count}-${reference}`,
        when: "Tid",
        where: "Plats",
        reference: "Bokningsreferens",
        payment: "Betalning",
        admitsOne: "Visa QR-koden i entrén. Biljetten gäller för en person.",
        help: "Frågor?",
      }
    : {
        ticketLabel: (number: number, count: number) => `Ticket ${number} of ${count}`,
        fileStem: (number: number, count: number, reference: string) =>
          `ticket-${number}-of-${count}-${reference}`,
        when: "When",
        where: "Where",
        reference: "Booking reference",
        payment: "Payment",
        admitsOne: "Show the QR code at the entrance. This ticket admits one person.",
        help: "Questions?",
      };
}

export function emailCopy(locale: DeliveryLocale) {
  return locale === "sv"
    ? {
        subject: (title: string) => `Dina biljetter till ${title}`,
        greeting: (name: string) => `Hej ${name}!`,
        intro: (title: string) => `Tack för din bokning. Här är dina biljetter till ${title}.`,
        event: "Evenemang",
        quantity: "Antal biljetter",
        attachments:
          "Varje biljett är en egen PDF med en QR-kod. Skriv ut dem eller visa dem i mobilen. Du kan skicka en biljett vidare till den som ska använda den, så att ni kan komma var för sig.",
        wallet:
          "Öppna biljettens .pkpass-bilaga på din iPhone för att lägga till den i Apple Wallet.",
        help: (support: string) =>
          `Har du frågor eller saknas något? Svara på det här mejlet eller skriv till ${support}.`,
      }
    : {
        subject: (title: string) => `Your tickets for ${title}`,
        greeting: (name: string) => `Hi ${name},`,
        intro: (title: string) => `Thank you for booking. Here are your tickets for ${title}.`,
        event: "Event",
        quantity: "Tickets",
        attachments:
          "Each ticket is a separate PDF with a QR code. Print them or show them on your phone. You can forward a ticket to the person who will use it, so your party can arrive separately.",
        wallet: "Open each ticket’s .pkpass attachment on your iPhone to add it to Apple Wallet.",
        help: (support: string) =>
          `Questions or something missing? Reply to this email or write to ${support}.`,
      };
}
