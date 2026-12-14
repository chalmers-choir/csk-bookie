import type {
  OrganizerEvent,
  OrganizerEventInput,
  OrganizerEventPatch,
  OrganizerPerformance,
  PerformanceInput,
  PerformancePatch,
  Subchoir,
} from "~/api/generated/types.gen";
import { subchoirOrder } from "~/shared/subchoirs";

/**
 * What the Organizer edits for the whole Event: the copy, the Location, the link, the performing
 * Subchoirs and the ticket settings.
 */
export interface EventDetailsValues {
  title: string;
  /** One or two sentences for cards and the top of the guest page. */
  summary: string;
  /** Plain-text paragraphs separated by blank lines. */
  body: string;
  /** Optional. Blank means no note. */
  paymentNote: string;
  venue: string;
  address: string;
  slug: string;
  subchoirs: Subchoir[];
  priceClasses: PriceClassDraft[];
  allowReservations: boolean;
}

/**
 * What the Organizer edits for one Performance. Wall times are `YYYY-MM-DDTHH:mm` in the
 * Performance zone, with either half blank while it is being entered. An empty booking time
 * means the server default applies.
 */
export interface PerformanceValues {
  /** Whether the Performance replaces the Event's Location with `venue` and `address`. */
  differentLocation: boolean;
  venue: string;
  address: string;
  timeZone: string;
  startsAt: string;
  bookingOpensAt: string;
  bookingClosesAt: string;
  capacity: string;
}

export interface PriceClassDraft {
  id: string;
  name: string;
  online: string;
  door: string;
}

export type EventDetailsField = keyof EventDetailsValues;
export type PerformanceField = keyof PerformanceValues;

export const newEventCurrency = "SEK";

export function newEventDetails(): EventDetailsValues {
  return {
    title: "",
    summary: "",
    body: "",
    paymentNote: "",
    venue: "",
    address: "",
    slug: "",
    subchoirs: [],
    priceClasses: [{ id: crypto.randomUUID(), name: "Ordinary", online: "", door: "" }],
    allowReservations: false,
  };
}

export const newPerformance: PerformanceValues = {
  differentLocation: false,
  venue: "",
  address: "",
  timeZone: "Europe/Stockholm",
  startsAt: "",
  bookingOpensAt: "",
  bookingClosesAt: "",
  capacity: "",
};

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const wallTimePattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** Suggests a link name from a title: `Vårkonsert 2027` becomes `varkonsert-2027`. */
export function slugFromTitle(title: string) {
  return title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
}

function currencyFractionDigits(currency: string) {
  try {
    return (
      new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
        .maximumFractionDigits ?? 2
    );
  } catch {
    return null;
  }
}

/** Reads a door price typed in major units, such as `150` or `150,50` kronor, as minor units. */
export function parsePrice(value: string, currency: string) {
  const digits = currencyFractionDigits(currency);
  const match = /^(\d+)(?:[.,](\d+))?$/.exec(value.trim());
  if (digits === null || !match) return null;
  const [, whole = "", fraction = ""] = match;
  if (fraction.length > digits) return null;
  const minor = Number(whole) * 10 ** digits + Number(fraction.padEnd(digits, "0") || 0);
  return Number.isSafeInteger(minor) && minor <= 2_147_483_647 ? minor : null;
}

export function formatPrice(amountMinor: number, currency: string) {
  const digits = currencyFractionDigits(currency) ?? 2;
  if (digits === 0 || amountMinor % 10 ** digits === 0) return String(amountMinor / 10 ** digits);
  return (amountMinor / 10 ** digits).toFixed(digits);
}

function parseCapacity(value: string) {
  if (!/^\d+$/.test(value.trim())) return null;
  const capacity = Number(value);
  return capacity <= 2_147_483_647 ? capacity : null;
}

export function eventDetailsFrom(event: OrganizerEvent): EventDetailsValues {
  return {
    title: event.title,
    summary: event.summary,
    body: event.body,
    paymentNote: event.paymentNote ?? "",
    venue: event.venue,
    address: event.address,
    slug: event.slug,
    subchoirs: event.subchoirs,
    priceClasses: event.priceClasses.map(({ id, name, onlinePriceMinor, doorPriceMinor }) => ({
      id,
      name,
      online: formatPrice(onlinePriceMinor, event.currency),
      door: doorPriceMinor === null ? "" : formatPrice(doorPriceMinor, event.currency),
    })),
    allowReservations: event.allowReservations,
  };
}

export function performanceValuesFrom(show: OrganizerPerformance): PerformanceValues {
  return {
    differentLocation: show.locationOverride !== null,
    venue: show.locationOverride?.venue ?? "",
    address: show.locationOverride?.address ?? "",
    timeZone: show.schedule.timeZone,
    startsAt: show.schedule.startsAtLocal,
    bookingOpensAt: show.schedule.bookingOpensAtLocal ?? "",
    bookingClosesAt: show.schedule.bookingClosesAtLocal ?? "",
    capacity: String(show.capacity),
  };
}

export function lockedPerformanceFields(show: OrganizerPerformance | null) {
  const locked = new Set<PerformanceField>();
  if (!show) return locked;
  if (show.hasBookings) {
    for (const field of ["differentLocation", "venue", "address", "startsAt"] as const) {
      locked.add(field);
    }
  }
  if (show.status === "published" && show.started) {
    for (const field of ["capacity", "bookingOpensAt", "bookingClosesAt"] as const) {
      locked.add(field);
    }
  }
  return locked;
}

export type DraftProblem =
  | "copyRequired"
  | "slugInvalid"
  | "venueRequired"
  | "addressRequired"
  | "locationRequired"
  | "dateTimeIncomplete"
  | "closesAfterStart"
  | "opensAfterClose"
  | "capacityInvalid"
  | "capacityBelowReserved"
  | "priceInvalid"
  | "priceClassRequired"
  | "doorPriceInvalid";

export const draftProblemMessages: Record<DraftProblem, string> = {
  copyRequired: "A published Event needs a title, summary and body.",
  slugInvalid: "Use lowercase letters, numbers and single hyphens, such as spring-concert.",
  venueRequired: "Enter the venue.",
  addressRequired: "Enter the street address.",
  locationRequired: "A published Event needs a venue and an address.",
  dateTimeIncomplete: "Choose both a date and a time.",
  closesAfterStart: "Booking must close no later than the performance start.",
  opensAfterClose: "Booking must open before it closes.",
  capacityInvalid: "Enter a whole number of places.",
  capacityBelowReserved: "Capacity can’t go below the Tickets already reserved.",
  priceInvalid: "Enter an online price for each class. Use 0 for free admission.",
  priceClassRequired: "Add at least one price class and give each class a name.",
  doorPriceInvalid: "Leave the door price blank or enter a price higher than the online price.",
};

/** Checks the Event details the way the server will, so most problems show before a save. */
export function validateEventDetails(
  values: EventDetailsValues,
  { published, currency }: { published: boolean; currency: string },
) {
  const problems: Partial<Record<EventDetailsField, DraftProblem>> = {};
  if (published && !values.title.trim()) problems.title = "copyRequired";
  if (published && !values.summary.trim()) problems.summary = "copyRequired";
  if (published && !values.body.trim()) problems.body = "copyRequired";
  if (published && !values.venue.trim()) problems.venue = "locationRequired";
  if (published && !values.address.trim()) problems.address = "locationRequired";
  if (!slugPattern.test(values.slug)) problems.slug = "slugInvalid";
  if (!values.priceClasses.length || values.priceClasses.some(({ name }) => !name.trim())) {
    problems.priceClasses = "priceClassRequired";
  } else {
    for (const { online, door } of values.priceClasses) {
      const onlinePrice = parsePrice(online, currency);
      const doorPrice = parsePrice(door, currency);
      if (onlinePrice === null) problems.priceClasses = "priceInvalid";
      else if (door.trim() && (doorPrice === null || doorPrice <= onlinePrice)) {
        problems.priceClasses = "doorPriceInvalid";
      }
    }
  }
  return problems;
}

/** Checks a Performance the way the server will. */
export function validatePerformance(
  values: PerformanceValues,
  { reservedTicketCount }: { reservedTicketCount: number },
) {
  const problems: Partial<Record<PerformanceField, DraftProblem>> = {};
  if (values.differentLocation && !values.venue.trim()) problems.venue = "venueRequired";
  if (values.differentLocation && !values.address.trim()) problems.address = "addressRequired";

  for (const field of ["startsAt", "bookingOpensAt", "bookingClosesAt"] as const) {
    const value = values[field];
    const optional = field !== "startsAt";
    if ((value || !optional) && !wallTimePattern.test(value)) {
      problems[field] = "dateTimeIncomplete";
    }
  }
  const { startsAt, bookingOpensAt, bookingClosesAt } = values;
  // Same-zone wall times in this fixed format compare correctly as strings.
  if (!problems.startsAt && !problems.bookingClosesAt && bookingClosesAt > startsAt) {
    problems.bookingClosesAt = "closesAfterStart";
  }
  const closes = bookingClosesAt || startsAt;
  if (!problems.bookingOpensAt && bookingOpensAt && closes && bookingOpensAt >= closes) {
    problems.bookingOpensAt = "opensAfterClose";
  }

  const capacity = parseCapacity(values.capacity);
  if (capacity === null) problems.capacity = "capacityInvalid";
  else if (capacity < reservedTicketCount) problems.capacity = "capacityBelowReserved";
  return problems;
}

function editableEventInput(values: EventDetailsValues, currency: string) {
  return {
    slug: values.slug,
    title: values.title.trim(),
    summary: values.summary.trim(),
    body: values.body.trim(),
    paymentNote: values.paymentNote.trim() || null,
    subchoirs: subchoirOrder.filter((code) => values.subchoirs.includes(code)),
    venue: values.venue.trim(),
    address: values.address.trim(),
    priceClasses: values.priceClasses.map(({ id, name, online, door }) => ({
      id,
      name: name.trim(),
      onlinePriceMinor: parsePrice(online, currency) ?? 0,
      doorPriceMinor: parsePrice(door, currency),
    })),
    allowReservations: values.allowReservations,
  };
}

/** Builds the create body. Call only after `validateEventDetails` reports no problems. */
export function eventInput(values: EventDetailsValues): OrganizerEventInput {
  return { ...editableEventInput(values, newEventCurrency), currency: newEventCurrency };
}

export function performanceInput(values: PerformanceValues): PerformanceInput {
  return {
    locationOverride: values.differentLocation
      ? { venue: values.venue.trim(), address: values.address.trim() }
      : null,
    schedule: {
      timeZone: values.timeZone,
      startsAtLocal: values.startsAt,
      bookingOpensAtLocal: values.bookingOpensAt || null,
      bookingClosesAtLocal: values.bookingClosesAt || null,
    },
    capacity: parseCapacity(values.capacity) ?? 0,
  };
}

/** The keys whose built value differs, so a save never rewrites what another Organizer edited. */
function changedOnly<Body extends object>(next: Body, before: Body): Partial<Body> {
  const patch: Partial<Body> = {};
  for (const key of Object.keys(next) as (keyof Body)[]) {
    if (JSON.stringify(next[key]) !== JSON.stringify(before[key])) patch[key] = next[key];
  }
  return patch;
}

export function eventPatch(saved: OrganizerEvent, values: EventDetailsValues): OrganizerEventPatch {
  return changedOnly(
    editableEventInput(values, saved.currency),
    editableEventInput(eventDetailsFrom(saved), saved.currency),
  );
}

export function performancePatch(
  saved: OrganizerPerformance,
  values: PerformanceValues,
): PerformancePatch {
  return changedOnly(performanceInput(values), performanceInput(performanceValuesFrom(saved)));
}
