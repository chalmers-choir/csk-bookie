function localDate(instant: Date, timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}

/**
 * Order Performances for door selection: today's and upcoming ones by start time, then past ones
 * with the most recent first. "Today" is the calendar date in each Performance's own time zone.
 */
export function orderDoorPerformances<
  Show extends { startsAt: Date; timeZone: string; id: string },
>(shows: Show[], now: Date): Show[] {
  const isCurrent = (show: Show) =>
    localDate(show.startsAt, show.timeZone) >= localDate(now, show.timeZone);
  const byStart = (a: Show, b: Show) =>
    a.startsAt.getTime() - b.startsAt.getTime() || a.id.localeCompare(b.id);
  const current = shows.filter(isCurrent).sort(byStart);
  const past = shows.filter((show) => !isCurrent(show)).sort((a, b) => byStart(b, a));
  return [...current, ...past];
}
