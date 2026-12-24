/** The languages Bookie speaks. Guests and staff both start in Swedish. */
export type Locale = "sv" | "en";

/** Regional forms of the languages, for dates, times and money. */
export const intlLocale: Record<Locale, string> = { sv: "sv-SE", en: "en-GB" };
