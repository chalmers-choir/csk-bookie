import { useEnvironment } from "~/api/environment";
import { guestMessages, type GuestLocale } from "~/shared/guest-locale";
import { isTestSite } from "./environment-badge";

const choirWebsite = "https://chalmerssangkor.se";

/** Tells guests that the concerts here aren't real: on staging and dev always, in production until Bookie opens. */
export function SiteNotice({ locale }: { locale: GuestLocale }) {
  const t = guestMessages[locale];
  const environment = useEnvironment();
  if (isTestSite(environment, import.meta.env.DEV)) {
    return <Notice text={t.testSiteNotice} link={t.goToRealSite} />;
  }
  // When Bookie opens for guests, remove this, its two messages, and `notOpenYet` in the API's public pages.
  if (environment === "production") {
    return <Notice text={t.notOpenNotice} link={t.goToChoirWebsite} />;
  }
  return null;
}

function Notice({ text, link }: { text: string; link: string }) {
  return (
    <aside className="bg-amber-200 px-4 py-3 text-center text-sm text-balance font-semibold text-amber-950">
      <p>{text}</p>
      <a href={choirWebsite} className="text-inherit underline">
        {link}
      </a>
    </aside>
  );
}
