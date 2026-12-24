import { useEnvironment } from "~/api/environment";
import { guestMessages, type GuestLocale } from "~/shared/guest-locale";
import { isTestSite } from "./environment-badge";

const realSite = "https://chalmerssangkor.se";

/** Tells guests who end up on staging or dev that the concerts there aren't real. */
export function TestSiteNotice({ locale }: { locale: GuestLocale }) {
  const t = guestMessages[locale];
  if (!isTestSite(useEnvironment(), import.meta.env.DEV)) return null;
  return (
    <aside
      aria-label={t.testSite}
      className="bg-amber-200 px-4 py-3 text-center text-sm font-semibold text-amber-950"
    >
      <p>{t.testSiteNotice}</p>
      <a href={realSite} className="text-inherit underline">
        {t.goToRealSite}
      </a>
    </aside>
  );
}
