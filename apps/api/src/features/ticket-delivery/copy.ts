import { type BookingLine, bookingTotalDue } from "~/features/bookings/price";
import type { Location } from "~/features/events/performance";

export type DeliveryLocale = "sv" | "en";

/** Everything a Ticket delivery displays, read from the stored Booking, Event and Tickets. */
export interface TicketDeliveryContent {
  locale: DeliveryLocale;
  recipient: { name: string; email: string };
  booking: {
    reference: string;
    lines: BookingLine[];
    currency: string;
    paidAtDoor?: boolean;
    paidOnline?: boolean;
    testPayment?: boolean;
  };
  event: {
    title: string;
    summary: string;
    paymentNote: string | null;
    location: Location;
    startsAt: Date;
    timeZone: string;
  };
  tickets: { number: number; scanCode: string; priceClassName: string }[];
}

const intlLocale = { sv: "sv-SE", en: "en-GB" } as const;

// Date and time are formatted apart and joined here, because how ICU joins dateStyle and
// timeStyle changes between CLDR releases and would make the Ticket text depend on the runtime.
const timeJoiner = { sv: " kl. ", en: " at " } as const;

export function formatEventStart(content: TicketDeliveryContent) {
  const options = { timeZone: content.event.timeZone } as const;
  const locale = intlLocale[content.locale];
  const date = new Intl.DateTimeFormat(locale, { ...options, dateStyle: "full" });
  const time = new Intl.DateTimeFormat(locale, { ...options, timeStyle: "short" });
  const startsAt = content.event.startsAt;
  return `${date.format(startsAt)}${timeJoiner[content.locale]}${time.format(startsAt)}`;
}

export function formatLocation({ event: { location } }: TicketDeliveryContent) {
  return `${location.venue}, ${location.address}`;
}

export function formatMoney(content: TicketDeliveryContent, minor: number) {
  const formatter = new Intl.NumberFormat(intlLocale[content.locale], {
    style: "currency",
    currency: content.booking.currency,
  });
  const digits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
  return formatter.format(minor / 10 ** digits);
}

/** Whether the party still owes money that the door collects. */
export function isDueAtDoor(content: TicketDeliveryContent) {
  return (
    bookingTotalDue(content.booking.lines) > 0 &&
    !content.booking.paidOnline &&
    !content.booking.paidAtDoor
  );
}

/** The payment line shared by the email and each Ticket: one payment covers the whole party. */
export function paymentSummary(content: TicketDeliveryContent) {
  const totalDueMinor = bookingTotalDue(content.booking.lines);
  if (totalDueMinor === 0) {
    return content.locale === "sv" ? "Fri entré" : "Free admission";
  }
  const total = formatMoney(content, totalDueMinor);
  if (content.booking.paidOnline) {
    const label = content.locale === "sv" ? "betalt online" : "paid online";
    return `${total} ${label}${content.booking.testPayment ? " (test)" : ""}`;
  }
  if (content.booking.paidAtDoor) {
    return content.locale === "sv" ? `${total} betalt i entrén` : `${total} paid at the door`;
  }
  return content.locale === "sv"
    ? `${total} betalas i entrén, en gång för hela sällskapet`
    : `${total} due at the door, paid once for the whole party`;
}

export function ticketCopy(locale: DeliveryLocale) {
  return locale === "sv"
    ? {
        ticketLabel: (number: number, count: number) => `Biljett ${number} av ${count}`,
        fileName: (number: number, count: number, reference: string) =>
          `biljett-${number}-av-${count}-${reference}.pdf`,
        when: "Tid",
        where: "Plats",
        reference: "Bokningsreferens",
        payment: "Betalning",
        admitsOne: "Visa QR-koden i entrén. Biljetten gäller för en person.",
        help: "Frågor?",
      }
    : {
        ticketLabel: (number: number, count: number) => `Ticket ${number} of ${count}`,
        fileName: (number: number, count: number, reference: string) =>
          `ticket-${number}-of-${count}-${reference}.pdf`,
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
        help: (support: string) =>
          `Questions or something missing? Reply to this email or write to ${support}.`,
      };
}
