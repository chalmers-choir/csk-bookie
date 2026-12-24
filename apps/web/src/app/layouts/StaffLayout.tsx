import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "~/shared/i18n/translations";
import { Link, Outlet } from "@tanstack/react-router";
import { StaffSessionControls } from "~/auth/StaffSessionControls";
import { staffSessionQuery } from "~/auth/staff-session";
import { LanguagesIcon } from "lucide-react";
import { useDocumentLanguage } from "~/shared/guest-locale";
import { useChangeStaffLocale } from "~/shared/i18n/StaffLocaleProvider";
import { Button } from "~/shared/ui/button";
import { SiteHeader } from "./SiteHeader";

export function StaffLayout() {
  const t = useTranslations();
  const locale = useLocale();
  const changeLocale = useChangeStaffLocale();
  useDocumentLanguage(locale);
  const session = useQuery(staffSessionQuery);

  return (
    <>
      <SiteHeader
        label={t("App.staff")}
        home={{ to: "/staff", search: {} }}
        navLabel={t("App.staffNavigation")}
      >
        <div className="flex items-center gap-1 sm:gap-4">
          <Link
            to="/"
            className="text-sm font-medium whitespace-nowrap text-muted-foreground no-underline transition-colors hover:text-foreground"
          >
            {t("App.publicSite")}
          </Link>
          <Button
            variant="ghost"
            size="sm"
            lang={locale === "sv" ? "en" : "sv"}
            aria-label={t("App.switchLanguage")}
            onClick={() => changeLocale(locale === "sv" ? "en" : "sv")}
          >
            <LanguagesIcon aria-hidden="true" />
            <span className="hidden sm:inline">{t("App.switchLanguage")}</span>
          </Button>
          {session.data && <StaffSessionControls session={session.data} />}
        </div>
      </SiteHeader>
      <main className="site-width pb-16">
        <Outlet />
      </main>
    </>
  );
}
