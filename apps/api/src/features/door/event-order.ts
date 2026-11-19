function localDate(instant: Date, timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}

/**
 * Order Events for door selection: today's and upcoming Events by start time, then past Events
 * with the most recent first. "Today" is the calendar date in each Event's own time zone.
 */
export function orderDoorEvents<Event extends { startsAt: Date; timeZone: string; id: string }>(
  events: Event[],
  now: Date,
): Event[] {
  const isCurrent = (event: Event) =>
    localDate(event.startsAt, event.timeZone) >= localDate(now, event.timeZone);
  const byStart = (a: Event, b: Event) =>
    a.startsAt.getTime() - b.startsAt.getTime() || a.id.localeCompare(b.id);
  const current = events.filter(isCurrent).sort(byStart);
  const past = events.filter((event) => !isCurrent(event)).sort((a, b) => byStart(b, a));
  return [...current, ...past];
}
