import { Link, Outlet } from "@tanstack/react-router";
import { LanguagesIcon } from "lucide-react";
import { guestMessages, type GuestLocale, useDocumentLanguage } from "~/shared/guest-locale";
import { buttonVariants } from "~/shared/ui/button";
import { SiteHeader } from "./SiteHeader";
import { TestSiteNotice } from "./TestSiteNotice";

export function PublicLayout({ locale }: { locale: GuestLocale }) {
  useDocumentLanguage(locale);
  const target = locale === "sv" ? "en" : "sv";

  return (
    <>
      <TestSiteNotice locale={locale} />
      <SiteHeader
        label="Tickets"
        home={{ to: "/", search: locale === "en" ? { lang: "en" } : {} }}
        navLabel={locale === "sv" ? "Huvudnavigation" : "Main navigation"}
      >
        <Link
          to="."
          search={(previous) => ({ ...previous, lang: target === "en" ? "en" : undefined })}
          hash
          replace
          resetScroll={false}
          lang={target}
          className={buttonVariants({ variant: "ghost", size: "lg" })}
        >
          <LanguagesIcon aria-hidden="true" />
          {guestMessages[locale].switchLanguage}
        </Link>
      </SiteHeader>
      <main className="site-width pb-16">
        <Outlet />
      </main>
    </>
  );
}
