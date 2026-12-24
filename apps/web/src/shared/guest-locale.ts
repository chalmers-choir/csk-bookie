import { useEffect } from "react";
import { intlLocale, type Locale } from "./locale";

/** Languages offered by the guest UI. Swedish is the default on the shared Event link. */
export type GuestLocale = Locale;

export interface GuestSearch {
  lang?: "en";
  performance?: string;
}

/** Keeps the shared Event link Swedish and carries English as `?lang=en`. */
export function parseGuestSearch(search: Record<string, unknown>): GuestSearch {
  return {
    ...(search.lang === "en" && { lang: "en" as const }),
    ...(typeof search.performance === "string" && { performance: search.performance }),
  };
}

export function guestLocaleFrom(search: GuestSearch): GuestLocale {
  return search.lang ?? "sv";
}

/** Keeps the document language in step with the page for screen readers and hyphenation. */
export function useDocumentLanguage(locale: GuestLocale) {
  useEffect(() => {
    const previous = document.documentElement.lang;
    document.documentElement.lang = locale;
    return () => {
      document.documentElement.lang = previous;
    };
  }, [locale]);
}

export function formatEventDateTime(locale: GuestLocale, iso: string, timeZone: string) {
  return new Intl.DateTimeFormat(intlLocale[locale], {
    dateStyle: "full",
    timeStyle: "short",
    timeZone,
  }).format(new Date(iso));
}

/** Formats an amount in minor units, such as öre, using the currency's own fraction digits. */
export function formatMoney(locale: GuestLocale, amountMinor: number, currency: string) {
  const fractionDigits =
    new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
      .maximumFractionDigits ?? 2;
  const amount = amountMinor / 10 ** fractionDigits;
  return new Intl.NumberFormat(intlLocale[locale], {
    style: "currency",
    currency,
    minimumFractionDigits: Number.isInteger(amount) ? 0 : fractionDigits,
  }).format(amount);
}

const sv = {
  testSiteNotice: "Det här är en testsida. Inget här är på riktigt.",
  goToRealSite: "Gå till den riktiga sidan",
  notOpenNotice: "Biljettsidan är inte klar än. Inget här går att boka på riktigt.",
  goToChoirWebsite: "Gå till körens webbplats",
  concertHeadline: "Körsång live",
  concertInvitation: "Välkommen på konsert med Chalmers Sångkör.",
  seeConcerts: "Se konserter",
  ticketsAndInfo: "Biljetter och info",
  concertStageAlt: "En kör sjunger inför publik.",
  concertSingersAlt: "Sångare sjunger med svarta notmappar i händerna.",
  concertPhotoCredit: "Exempelbilder",
  eventsHeading: "Evenemang",
  loadingEvents: "Laddar evenemang…",
  eventsLoadFailed: "Det gick inte att ladda evenemangen.",
  noPublishedEvents: "Det finns inga publicerade evenemang just nu.",
  loadingEvent: "Laddar evenemang…",
  loadFailedTitle: "Det gick inte att ladda evenemanget",
  loadFailedBody: "Kontrollera din anslutning och försök igen.",
  retry: "Försök igen",
  retrying: "Försöker igen…",
  unavailableTitle: "Evenemanget är inte tillgängligt",
  unavailableBody: "Kontrollera evenemangslänken du fick från CSK.",
  languageNav: "Språk",
  switchLanguage: "In English",
  when: "När",
  where: "Var",
  directions: "Hitta hit",
  posterFor: (title: string) => `Affisch för ${title}`,
  doorPrice: "Pris i dörren",
  freeAdmission: "Fri entré",
  photoCredit: "Foto",
  bookTickets: "Boka biljetter",
  bookingOpensSoon: "Bokningen öppnar snart",
  bookingOpensAt: (when: string) => `Bokningen öppnar ${when}.`,
  bookingClosed: "Bokningen är stängd",
  bookingClosedBody: "Det går inte att boka biljetter till det här evenemanget just nu.",
  freeEntryBody: "Du behöver ingen biljett. Kom som du är!",
  choosePerformance: "Välj föreställning",
  upcomingPerformances: (count: number) => `${count} föreställningar`,
  pastEvent: "Evenemanget har ägt rum",
  performanceUnavailable: "Den valda föreställningen är inte längre tillgänglig.",
  soldOut: "Slutsålt",
  soldOutBody: "Alla biljetter till det här evenemanget är bokade.",
  name: "Namn",
  email: "E-post",
  emailHint: "Vi mejlar biljetterna hit.",
  haveDiscountCode: "Har du en rabattkod?",
  discountCode: "Rabattkod",
  applyDiscount: "Använd kod",
  applyingDiscount: "Kontrollerar…",
  removeDiscount: "Ta bort kod",
  discountApplied: (code: string) => `Rabattkod ${code} används`,
  discountInvalid: "Koden kan inte användas här. Kontrollera koden och försök igen.",
  discountTryAgain: "Det gick inte att kontrollera koden. Försök igen.",
  discountRemaining: (count: number) =>
    count === 1 ? "1 rabatterad biljett kvar." : `${count} rabatterade biljetter kvar.`,
  discountUnavailable:
    "Rabattkoden är inte längre tillgänglig. Ändra ditt biljettval för att fortsätta.",
  editTickets: "Ändra biljettval",
  quantity: "Antal biljetter",
  quantityHint: "1–10 biljetter per bokning.",
  fewerTickets: "Färre biljetter",
  moreTickets: "Fler biljetter",
  dueAtDoor: (total: string, quantity: number) =>
    `${total} betalas i dörren för ${quantity} ${quantity === 1 ? "biljett" : "biljetter"}.`,
  freeTotal: "Fri entré – inget att betala.",
  mollieOption: "Betala online med Mollie",
  mollieContinue: "Fortsätt till betalning",
  onlineTotal: (total: string) => `${total} totalt i kassan.`,
  mollieStatus: "Betalning",
  mollieStatusError: "Det gick inte att läsa betalningsstatus.",
  mollieUnavailable: "Vi hittade ingen betalning för den här länken.",
  molliePending: "Vi väntar på betalningsbekräftelse från Mollie.",
  mollieConfirmed: "Betalningen är bekräftad. Dina QR-biljetter har lagts i kö för e-post.",
  mollieFailed: "Betalningen slutfördes inte. Inga biljetter har utfärdats.",
  mollieExpired:
    "Tiden för platsreservationen gick ut. Om du har betalat, kontrollera din e-post och uppdatera sidan innan du försöker igen.",
  mollieNeedsReview: "Betalningen behöver kontrolleras. Inga biljetter har utfärdats.",
  backToEvent: "Tillbaka till evenemanget",
  checkout: "Kassa",
  continueToCheckout: "Fortsätt till kassan",
  returnToCheckout: "Tillbaka till kassan",
  orderSummary: "Din bokning",
  contactDetails: "Kontaktuppgifter",
  paymentDetails: "Betalning",
  ticketPrice: "Pris per biljett",
  orderTotal: "Totalt",
  bookingUnavailable:
    "Det går inte att boka biljetter just nu. Gå tillbaka till evenemanget för aktuell information.",
  submit: "Boka",
  reserveAtDoor: "Reservera och betala i dörren",
  paidUnavailable: "Betalning är inte tillgänglig för de valda biljetterna.",
  reviewSelection: "Biljettalternativen har ändrats. Kontrollera ditt val innan du fortsätter.",
  savePerTicket: (amount: string) => `Spara ${amount} per biljett online`,
  saveOnSelection: (amount: string) => `Spara ${amount} online för ditt val`,
  onlinePrice: "Onlinepris",
  submitting: "Bokar…",
  nameRequired: "Ange ditt namn.",
  emailInvalid: "Ange en giltig e-postadress.",
  quantityRange: "Välj mellan 1 och 10 biljetter.",
  uncertainTitle: "Vi kunde inte bekräfta din bokning",
  uncertainBody:
    "Dina uppgifter är sparade. Försök igen så skickar vi exakt samma bokning – du blir inte bokad två gånger.",
  acceptPrice: "Använd det nya priset",
  insufficientCapacity: (quantity: number) =>
    `Det finns inte ${quantity} biljetter tillgängliga. Gå tillbaka till evenemanget och välj färre biljetter.`,
  invalidRequest: "Kontrollera dina uppgifter och försök igen.",
  booked: "Bokningen är klar",
  bookingReference: "Bokningsnummer",
  event: "Evenemang",
  tickets: "Biljetter",
  performers: (subchoirs: string) => `Medverkande: ${subchoirs}`,
  total: "Totalt",
  paymentDueAtDoor: "Betalas i dörren",
  paymentMethod: "Betalningssätt",
  recipient: "Biljetterna skickas till",
  mailQueued: (email: string) =>
    `Dina QR-biljetter skickas med e-post till ${email}. Visa dem i dörren.`,
};

export type GuestMessages = typeof sv;

const en: GuestMessages = {
  testSiteNotice: "This is a test site. Nothing here is real.",
  goToRealSite: "Go to the real site",
  notOpenNotice: "This ticket site isn't ready yet. Bookings here aren't real.",
  goToChoirWebsite: "Go to the choir's website",
  concertHeadline: "Hear the choir live",
  concertInvitation: "Join Chalmers Sångkör for a live concert.",
  seeConcerts: "See concerts",
  ticketsAndInfo: "Tickets and info",
  concertStageAlt: "A choir sings on stage in front of an audience.",
  concertSingersAlt: "Choir singers perform with black music folders in their hands.",
  concertPhotoCredit: "Placeholder photos",
  eventsHeading: "Events",
  loadingEvents: "Loading events…",
  eventsLoadFailed: "Couldn’t load the events.",
  noPublishedEvents: "There are no published events right now.",
  loadingEvent: "Loading event…",
  loadFailedTitle: "Couldn’t load the event",
  loadFailedBody: "Check your connection and try again.",
  retry: "Try again",
  retrying: "Retrying…",
  unavailableTitle: "Event unavailable",
  unavailableBody: "Check the event link you received from CSK.",
  languageNav: "Language",
  switchLanguage: "På svenska",
  when: "When",
  where: "Where",
  directions: "Getting there",
  posterFor: (title) => `Poster for ${title}`,
  doorPrice: "Door price",
  freeAdmission: "Free admission",
  photoCredit: "Photo",
  bookTickets: "Book tickets",
  bookingOpensSoon: "Booking opens soon",
  bookingOpensAt: (when) => `Booking opens ${when}.`,
  bookingClosed: "Booking is closed",
  bookingClosedBody: "Tickets for this event can’t be booked right now.",
  freeEntryBody: "No ticket needed. Just come along!",
  choosePerformance: "Choose a performance",
  upcomingPerformances: (count) => `${count} performances`,
  pastEvent: "This event has ended",
  performanceUnavailable: "The selected performance is no longer available.",
  soldOut: "Sold out",
  soldOutBody: "Every ticket for this event has been booked.",
  name: "Name",
  email: "Email",
  emailHint: "We’ll email the tickets here.",
  haveDiscountCode: "Have a discount code?",
  discountCode: "Discount code",
  applyDiscount: "Apply code",
  applyingDiscount: "Checking…",
  removeDiscount: "Remove code",
  discountApplied: (code: string) => `Discount code ${code} applied`,
  discountInvalid: "This code can’t be used here. Check the code and try again.",
  discountTryAgain: "Couldn’t check the code. Try again.",
  discountRemaining: (count: number) =>
    count === 1 ? "1 discounted ticket left." : `${count} discounted tickets left.`,
  discountUnavailable:
    "The discount code is no longer available. Change your ticket selection to continue.",
  editTickets: "Change ticket selection",
  quantity: "Number of tickets",
  quantityHint: "1–10 tickets per booking.",
  fewerTickets: "Fewer tickets",
  moreTickets: "More tickets",
  dueAtDoor: (total, quantity) =>
    `${total} due at the door for ${quantity} ${quantity === 1 ? "ticket" : "tickets"}.`,
  freeTotal: "Free admission – nothing to pay.",
  mollieOption: "Pay online with Mollie",
  mollieContinue: "Continue to checkout",
  onlineTotal: (total) => `${total} total in checkout.`,
  mollieStatus: "Payment",
  mollieStatusError: "Couldn’t load payment status.",
  mollieUnavailable: "We couldn’t find a payment for this link.",
  molliePending: "We’re waiting for Mollie to confirm your payment.",
  mollieConfirmed: "Payment confirmed. Your QR tickets are queued for email.",
  mollieFailed: "Payment didn’t complete. No tickets were issued.",
  mollieExpired:
    "The seat hold expired. No tickets were issued. If you paid, check your email and refresh here before trying again.",
  mollieNeedsReview: "The payment needs to be reviewed. No tickets were issued.",
  backToEvent: "Back to the event",
  checkout: "Checkout",
  continueToCheckout: "Continue to checkout",
  returnToCheckout: "Return to checkout",
  orderSummary: "Order summary",
  contactDetails: "Contact details",
  paymentDetails: "Payment",
  ticketPrice: "Price per ticket",
  orderTotal: "Total",
  bookingUnavailable:
    "Tickets can’t be booked right now. Go back to the event for the latest information.",
  submit: "Book",
  reserveAtDoor: "Reserve and pay at the door",
  paidUnavailable: "Payment is unavailable for the selected tickets.",
  reviewSelection: "Ticket options have changed. Review your selection before continuing.",
  savePerTicket: (amount) => `Save ${amount} per ticket online`,
  saveOnSelection: (amount) => `Save ${amount} online on your selection`,
  onlinePrice: "Online price",
  submitting: "Booking…",
  nameRequired: "Enter your name.",
  emailInvalid: "Enter a valid email address.",
  quantityRange: "Choose between 1 and 10 tickets.",
  uncertainTitle: "We couldn’t confirm your booking",
  uncertainBody:
    "Your details are saved. Try again and we’ll resend exactly the same booking – you won’t be booked twice.",
  acceptPrice: "Use the new price",
  insufficientCapacity: (quantity) =>
    `There aren’t ${quantity} tickets available. Go back to the event and choose fewer tickets.`,
  invalidRequest: "Check your details and try again.",
  booked: "You’re booked",
  bookingReference: "Booking reference",
  event: "Event",
  tickets: "Tickets",
  performers: (subchoirs) => `Performed by ${subchoirs}`,
  total: "Total",
  paymentDueAtDoor: "Due at the door",
  paymentMethod: "Payment method",
  recipient: "Tickets sent to",
  mailQueued: (email) => `Your QR tickets are queued for email to ${email}. Show them at the door.`,
};

export const guestMessages: Record<GuestLocale, GuestMessages> = { sv, en };
