/** Format an instant as staff see it at the venue: in the Event's own time zone. */
export function formatInEventTime(
  iso: string,
  timeZone: string,
  { showTimeZone = true }: { showTimeZone?: boolean } = {},
) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
    timeZoneName: showTimeZone ? "short" : undefined,
  }).format(new Date(iso));
}

/** The day and short month of an instant at the venue, for a compact date chip. */
export function eventDayParts(iso: string, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone })
    .formatToParts(new Date(iso))
    .reduce<Record<string, string>>((all, part) => ({ ...all, [part.type]: part.value }), {});
  return { day: parts.day ?? "", month: parts.month ?? "" };
}
