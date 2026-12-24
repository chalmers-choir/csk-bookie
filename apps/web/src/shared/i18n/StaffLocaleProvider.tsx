import { createContext, useContext, useState } from "react";
import { IntlProvider } from "use-intl";
import en from "../../../messages/en.json";
import sv from "../../../messages/sv.json";
import type { Locale } from "../locale";

const catalogues: Record<Locale, typeof en> = { sv, en };
const storageKey = "bookie:staff-locale";

const ChangeLocale = createContext<(locale: Locale) => void>(() => {});

/** Switches the staff pages to a language and remembers it in this browser. */
export function useChangeStaffLocale() {
  return useContext(ChangeLocale);
}

function savedLocale(): Locale {
  try {
    return localStorage.getItem(storageKey) === "en" ? "en" : "sv";
  } catch {
    return "sv";
  }
}

/**
 * Supplies the staff pages' texts and language: Swedish until someone picks English in this
 * browser. Guest pages take their language from the link instead; see `guest-locale.ts`.
 */
export function StaffLocaleProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocale] = useState(savedLocale);

  function change(next: Locale) {
    setLocale(next);
    try {
      localStorage.setItem(storageKey, next);
    } catch {
      /* Keep the choice for this visit. */
    }
  }

  return (
    <IntlProvider locale={locale} messages={catalogues[locale]} timeZone="Europe/Stockholm">
      <ChangeLocale value={change}>{children}</ChangeLocale>
    </IntlProvider>
  );
}
