import type {
  CreateOrganizerEventData,
  OrganizerEvent,
  UpdateOrganizerEventData,
} from "~/api/generated/types.gen";

type OrganizerEventInput = CreateOrganizerEventData["body"];
type OrganizerEventPatch = UpdateOrganizerEventData["body"];

/**
 * What the Organizer edits. Wall times are `YYYY-MM-DDTHH:mm` in the Event zone, with either
 * half blank while it is being entered. An empty booking time means the server default applies.
 */
export interface EventDraftValues {
  title: string;
  description: string;
  slug: string;
  venue: string;
  timeZone: string;
  startsAt: string;
  bookingOpensAt: string;
  bookingClosesAt: string;
  capacity: string;
  price: string;
  currency: string;
}

export type EventDraftField = keyof EventDraftValues;

export const newEventDraft: EventDraftValues = {
  title: "",
  description: "",
  slug: "",
  venue: "",
  timeZone: "Europe/Stockholm",
  startsAt: "",
  bookingOpensAt: "",
  bookingClosesAt: "",
  capacity: "",
  price: "0",
  currency: "SEK",
};

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const wallTimePattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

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

function formatPrice(amountMinor: number, currency: string) {
  const digits = currencyFractionDigits(currency) ?? 2;
  if (digits === 0 || amountMinor % 10 ** digits === 0) return String(amountMinor / 10 ** digits);
  return (amountMinor / 10 ** digits).toFixed(digits);
}

function parseCapacity(value: string) {
  if (!/^\d+$/.test(value.trim())) return null;
  const capacity = Number(value);
  return capacity <= 2_147_483_647 ? capacity : null;
}

export function draftValuesFrom(event: OrganizerEvent): EventDraftValues {
  return {
    title: event.title,
    description: event.description,
    slug: event.slug,
    venue: event.venue,
    timeZone: event.schedule.timeZone,
    startsAt: event.schedule.startsAtLocal,
    bookingOpensAt: event.schedule.bookingOpensAtLocal ?? "",
    bookingClosesAt: event.schedule.bookingClosesAtLocal ?? "",
    capacity: String(event.capacity),
    price: formatPrice(event.doorPriceMinor, event.currency),
    currency: event.currency,
  };
}

/** What the server allows to change right now. The server rechecks every rule on save. */
export function lockedDraftFields(event: OrganizerEvent | null, now: Date) {
  const locked = new Set<EventDraftField>();
  if (!event) return locked;
  if (event.hasBeenPublished) {
    locked.add("slug");
    locked.add("currency");
  }
  if (event.hasBookings) {
    for (const field of ["venue", "timeZone", "startsAt"] as const) locked.add(field);
  }
  if (event.status === "published" && now >= new Date(event.startsAt)) {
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
  priceInvalid: "Enter a price such as 150 or 150.50. Use 0 for free admission.",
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

/** Checks a draft the way the server will, so most problems show before a save. */
export function validateDraft(
  values: EventDraftValues,
  { published, reservedTicketCount }: { published: boolean; reservedTicketCount: number },
) {
  const problems: Partial<Record<EventDraftField, DraftProblem>> = {};
  if (published && !values.title.trim()) problems.title = "copyRequired";
  if (published && !values.description.trim()) problems.description = "copyRequired";
  if (!slugPattern.test(values.slug)) problems.slug = "slugInvalid";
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
  if (!/^[A-Z]{3}$/.test(values.currency) || currencyFractionDigits(values.currency) === null) {
    problems.currency = "currencyInvalid";
  } else if (parsePrice(values.price, values.currency) === null) {
    problems.price = "priceInvalid";
  }
  return problems;
}

/** Builds the create body. Call only after `validateDraft` reports no problems. */
export function draftInput(values: EventDraftValues): OrganizerEventInput {
  return {
    slug: values.slug,
    title: values.title.trim(),
    description: values.description.trim(),
    venue: values.venue.trim(),
    schedule: {
      timeZone: values.timeZone,
      startsAtLocal: values.startsAt,
      bookingOpensAtLocal: values.bookingOpensAt || null,
      bookingClosesAtLocal: values.bookingClosesAt || null,
    },
    capacity: parseCapacity(values.capacity) ?? 0,
    doorPriceMinor: parsePrice(values.price, values.currency) ?? 0,
    currency: values.currency,
  };
}

/**
 * Sends only what the Organizer changed, so a save never rewrites a field another Organizer
 * edited meanwhile and never touches a field the server has locked.
 */
export function draftPatch(saved: OrganizerEvent, values: EventDraftValues): OrganizerEventPatch {
  const next = draftInput(values);
  const before = draftInput(draftValuesFrom(saved));
  const patch: OrganizerEventPatch = {};
  for (const key of Object.keys(next) as (keyof OrganizerEventInput)[]) {
    if (JSON.stringify(next[key]) !== JSON.stringify(before[key])) {
      Object.assign(patch, { [key]: next[key] });
    }
  }
  return patch;
}
