import type {
  OrganizerEvent,
  OrganizerEventInput,
  OrganizerEventPatch,
  OrganizerPerformance,
  PerformanceInput,
  PerformancePatch,
} from "~/api/generated/types.gen";

/** What the Organizer edits for the whole Event: the copy, the link and the ticket settings. */
export interface EventDetailsValues {
  title: string;
  description: string;
  slug: string;
  priceClasses: PriceClassDraft[];
  allowReservations: boolean;
  currency: string;
}

/**
 * What the Organizer edits for one Performance. Wall times are `YYYY-MM-DDTHH:mm` in the
 * Performance zone, with either half blank while it is being entered. An empty booking time
 * means the server default applies.
 */
export interface PerformanceValues {
  venue: string;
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

export function newEventDetails(): EventDetailsValues {
  return {
    title: "",
    description: "",
    slug: "",
    priceClasses: [{ id: crypto.randomUUID(), name: "Ordinary", online: "", door: "" }],
    allowReservations: false,
    currency: "SEK",
  };
}

export const newPerformance: PerformanceValues = {
  venue: "",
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

export function currencyFractionDigits(currency: string) {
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
    description: event.description,
    slug: event.slug,
    priceClasses: event.priceClasses.map(({ id, name, onlinePriceMinor, doorPriceMinor }) => ({
      id,
      name,
      online: formatPrice(onlinePriceMinor, event.currency),
      door: doorPriceMinor === null ? "" : formatPrice(doorPriceMinor, event.currency),
    })),
    allowReservations: event.allowReservations,
    currency: event.currency,
  };
}

export function performanceValuesFrom(show: OrganizerPerformance): PerformanceValues {
  return {
    venue: show.venue,
    timeZone: show.schedule.timeZone,
    startsAt: show.schedule.startsAtLocal,
    bookingOpensAt: show.schedule.bookingOpensAtLocal ?? "",
    bookingClosesAt: show.schedule.bookingClosesAtLocal ?? "",
    capacity: String(show.capacity),
  };
}

/** What the server allows to change right now. The server rechecks every rule on save. */
export function lockedEventFields(event: OrganizerEvent | null) {
  const locked = new Set<EventDetailsField>();
  if (event?.hasBeenPublished) {
    locked.add("slug");
    locked.add("currency");
  }
  return locked;
}

export function lockedPerformanceFields(show: OrganizerPerformance | null) {
  const locked = new Set<PerformanceField>();
  if (!show) return locked;
  if (show.hasBookings) {
    for (const field of ["venue", "timeZone", "startsAt"] as const) locked.add(field);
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
  | "timeZoneInvalid"
  | "dateTimeIncomplete"
  | "closesAfterStart"
  | "opensAfterClose"
  | "capacityInvalid"
  | "capacityBelowReserved"
  | "priceInvalid"
  | "priceClassRequired"
  | "doorPriceInvalid"
  | "currencyInvalid";

export const draftProblemMessages: Record<DraftProblem, string> = {
  copyRequired: "A published Event needs a title and description.",
  slugInvalid: "Use lowercase letters, numbers and single hyphens, such as spring-concert.",
  venueRequired: "Enter the venue.",
  timeZoneInvalid: "Choose a time zone.",
  dateTimeIncomplete: "Choose both a date and a time.",
  closesAfterStart: "Booking must close no later than the performance start.",
  opensAfterClose: "Booking must open before it closes.",
  capacityInvalid: "Enter a whole number of places.",
  capacityBelowReserved: "Capacity can’t go below the Tickets already reserved.",
  priceInvalid: "Enter an online price for each class. Use 0 for free admission.",
  priceClassRequired: "Add at least one price class and give each class a name.",
  doorPriceInvalid: "Leave the door price blank or enter a price higher than the online price.",
  currencyInvalid: "Enter a three-letter currency code, such as SEK.",
};

function isTimeZone(timeZone: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone });
    return Boolean(timeZone);
  } catch {
    return false;
  }
}

/** Checks the Event details the way the server will, so most problems show before a save. */
export function validateEventDetails(
  values: EventDetailsValues,
  { published }: { published: boolean },
) {
  const problems: Partial<Record<EventDetailsField, DraftProblem>> = {};
  if (published && !values.title.trim()) problems.title = "copyRequired";
  if (published && !values.description.trim()) problems.description = "copyRequired";
  if (!slugPattern.test(values.slug)) problems.slug = "slugInvalid";
  if (!/^[A-Z]{3}$/.test(values.currency) || currencyFractionDigits(values.currency) === null) {
    problems.currency = "currencyInvalid";
  } else if (!values.priceClasses.length || values.priceClasses.some(({ name }) => !name.trim())) {
    problems.priceClasses = "priceClassRequired";
  } else {
    for (const { online, door } of values.priceClasses) {
      const onlinePrice = parsePrice(online, values.currency);
      const doorPrice = parsePrice(door, values.currency);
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
  if (!values.venue.trim()) problems.venue = "venueRequired";
  if (!isTimeZone(values.timeZone)) problems.timeZone = "timeZoneInvalid";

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

/** Builds the create body. Call only after `validateEventDetails` reports no problems. */
export function eventInput(values: EventDetailsValues): OrganizerEventInput {
  return {
    slug: values.slug,
    title: values.title.trim(),
    description: values.description.trim(),
    priceClasses: values.priceClasses.map(({ id, name, online, door }) => ({
      id,
      name: name.trim(),
      onlinePriceMinor: parsePrice(online, values.currency) ?? 0,
      doorPriceMinor: parsePrice(door, values.currency),
    })),
    allowReservations: values.allowReservations,
    currency: values.currency,
  };
}

export function performanceInput(values: PerformanceValues): PerformanceInput {
  return {
    venue: values.venue.trim(),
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
  return changedOnly(eventInput(values), eventInput(eventDetailsFrom(saved)));
}

export function performancePatch(
  saved: OrganizerPerformance,
  values: PerformanceValues,
): PerformancePatch {
  return changedOnly(performanceInput(values), performanceInput(performanceValuesFrom(saved)));
}
