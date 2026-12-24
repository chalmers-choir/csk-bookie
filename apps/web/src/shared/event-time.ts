import { intlLocale, type Locale } from "./locale";

/** Format an instant as staff see it at the venue: in the Event's own time zone. */
export function formatInEventTime(
  locale: Locale,
  iso: string,
  timeZone: string,
  { showTimeZone = true }: { showTimeZone?: boolean } = {},
) {
  return new Intl.DateTimeFormat(intlLocale[locale], {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
    timeZoneName: showTimeZone ? "short" : undefined,
  }).format(new Date(iso));
}
