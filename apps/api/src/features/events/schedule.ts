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
  };
};

export const eventLocalTimePattern =
  /^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::[0-5]\d(?:\.\d{1,3})?)?$/;

interface EventLocalSchedule {
  timeZone: string;
  startsAtLocal: string;
  bookingOpensAtLocal: string | null;
  bookingClosesAtLocal: string | null;
}

export function parseEventSchedule(schedule: EventLocalSchedule) {
  const { timeZone, startsAtLocal, bookingOpensAtLocal, bookingClosesAtLocal } = schedule;

  function parseTime(value: string | null) {
    if (value === null) return null;
    if (!eventLocalTimePattern.test(value)) throw new RangeError("Expected a local date and time");
    const time = Temporal.PlainDateTime.from(value).toZonedDateTime(timeZone, {
      disambiguation: "reject",
    });
    const date = new Date(time.epochMilliseconds);
    if (date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999) {
      throw new RangeError("Event time is outside the supported range");
    }
    return date;
  }

  try {
    // Temporal accepts numeric offsets too. Event schedules require a named time zone.
    if (/^[+-]/.test(timeZone)) return null;
    const startsAt = parseTime(startsAtLocal);
    const bookingOpensAt = parseTime(bookingOpensAtLocal);
    const bookingClosesAt = parseTime(bookingClosesAtLocal);
    if (!startsAt || (bookingClosesAt && bookingClosesAt > startsAt)) return null;
    if (bookingOpensAt && bookingOpensAt >= (bookingClosesAt ?? startsAt)) return null;
    return { timeZone, startsAt, bookingOpensAt, bookingClosesAt };
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}
