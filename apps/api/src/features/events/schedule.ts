// Bun provides Temporal at runtime. The pinned TypeScript libs lack its declarations.
const { Temporal } = globalThis as typeof globalThis & {
  Temporal: {
    PlainDateTime: {
      from(value: string): {
        toZonedDateTime(
          zone: string,
          options: { disambiguation: "reject" },
        ): {
          epochMilliseconds: number;
        };
      };
    };
    Instant: {
      fromEpochMilliseconds(milliseconds: number): {
        toZonedDateTimeISO(zone: string): {
          toPlainDateTime(): { toString(options: { smallestUnit: "minute" }): string };
        };
      };
    };
  };
};

export const eventLocalTimePattern =
  /^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::[0-5]\d(?:\.\d{1,3})?)?$/;

export interface EventLocalSchedule {
  timeZone: string;
  startsAtLocal: string;
  bookingOpensAtLocal: string | null;
  bookingClosesAtLocal: string | null;
}

export function parseLocalDateTime(value: string, timeZone: string) {
  if (!eventLocalTimePattern.test(value)) throw new RangeError("Expected a local date and time");
  const time = Temporal.PlainDateTime.from(value).toZonedDateTime(timeZone, {
    disambiguation: "reject",
  });
  const date = new Date(time.epochMilliseconds);
  if (date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999) {
    throw new RangeError("Local time is outside the supported range");
  }
  return date;
}

export function formatLocalDateTime(date: Date, timeZone: string) {
  return Temporal.Instant.fromEpochMilliseconds(date.getTime())
    .toZonedDateTimeISO(timeZone)
    .toPlainDateTime()
    .toString({ smallestUnit: "minute" });
}

export function parseEventSchedule(schedule: EventLocalSchedule) {
  const { timeZone, startsAtLocal, bookingOpensAtLocal, bookingClosesAtLocal } = schedule;

  try {
    // Temporal accepts numeric offsets too. Event schedules require a named time zone.
    if (/^[+-]/.test(timeZone)) return null;
    const startsAt = parseLocalDateTime(startsAtLocal, timeZone);
    const bookingOpensAt =
      bookingOpensAtLocal === null ? null : parseLocalDateTime(bookingOpensAtLocal, timeZone);
    const bookingClosesAt =
      bookingClosesAtLocal === null ? null : parseLocalDateTime(bookingClosesAtLocal, timeZone);
    if (!startsAt || (bookingClosesAt && bookingClosesAt > startsAt)) return null;
    if (bookingOpensAt && bookingOpensAt >= (bookingClosesAt ?? startsAt)) return null;
    return { timeZone, startsAt, bookingOpensAt, bookingClosesAt };
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

interface EventScheduleTimes {
  timeZone: string;
  startsAt: Date;
  bookingOpensAt: Date | null;
  bookingClosesAt: Date | null;
}

/** Shows stored instants as minute-precision wall times in the Event zone, the shape Organizers edit. */
export function formatEventSchedule(times: EventScheduleTimes): EventLocalSchedule {
  const { timeZone } = times;
  return {
    timeZone,
    startsAtLocal: formatLocalDateTime(times.startsAt, timeZone),
    bookingOpensAtLocal:
      times.bookingOpensAt && formatLocalDateTime(times.bookingOpensAt, timeZone),
    bookingClosesAtLocal:
      times.bookingClosesAt && formatLocalDateTime(times.bookingClosesAt, timeZone),
  };
}
