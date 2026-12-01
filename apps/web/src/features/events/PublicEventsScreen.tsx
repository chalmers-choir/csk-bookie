import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon, LanguagesIcon } from "lucide-react";
import { client } from "~/api/client";
import { listPublicEvents } from "~/api/generated/sdk.gen";
import {
  formatEventDateTime,
  guestMessages,
  type GuestLocale,
  useDocumentLanguage,
} from "~/shared/guest-locale";
import { Button, buttonVariants } from "~/shared/ui/button";

export function PublicEventsScreen({ locale }: { locale: GuestLocale }) {
  useDocumentLanguage(locale);
  const t = guestMessages[locale];
  const target = locale === "sv" ? "en" : "sv";
  const eventsQuery = useQuery({
    queryKey: ["public-events"],
    queryFn: async ({ signal }) => {
      const result = await listPublicEvents({ client, signal });
      if (!result.data) throw new Error("Could not load published events");
      return result.data;
    },
    retry: false,
  });

  return (
    <div className="mx-auto max-w-3xl pt-5 sm:pt-8">
      <nav aria-label={t.languageNav} className="flex justify-end">
        <Link
          className={buttonVariants({ variant: "ghost", size: "sm" })}
          to="/"
          search={target === "en" ? { lang: "en" } : {}}
          replace
          lang={target}
          hrefLang={target}
        >
          <LanguagesIcon aria-hidden="true" />
          {t.switchLanguage}
        </Link>
      </nav>
      <h1 className="display-title mt-4 mb-6 text-5xl sm:mt-6 sm:mb-8 sm:text-6xl">
        {t.eventsHeading}
      </h1>

      {eventsQuery.isPending && (
        <p className="text-muted-foreground" role="status">
          {t.loadingEvents}
        </p>
      )}
      {eventsQuery.isError && !eventsQuery.data && (
        <div className="grid justify-items-start gap-3">
          <p role="alert">{t.eventsLoadFailed}</p>
          <Button
            variant="outline"
            onClick={() => void eventsQuery.refetch()}
            disabled={eventsQuery.isFetching}
          >
            {eventsQuery.isFetching ? t.retrying : t.retry}
          </Button>
        </div>
      )}
      {eventsQuery.data?.length === 0 && (
        <p className="text-muted-foreground">{t.noPublishedEvents}</p>
      )}
      {eventsQuery.data && eventsQuery.data.length > 0 && (
        <ul className="divide-y rounded-xl border bg-card">
          {eventsQuery.data.map((event) => (
            <li key={event.slug}>
              <Link
                className="group flex items-center justify-between gap-4 rounded-md px-4 py-5 text-foreground no-underline hover:bg-accent/40 focus-visible:outline-offset-[-2px] sm:px-6"
                to="/events/$slug"
                params={{ slug: event.slug }}
                search={locale === "en" ? { lang: "en" } : {}}
              >
                <div className="grid min-w-0 gap-1">
                  <h2 className="display-title text-2xl group-hover:text-primary sm:text-3xl">
                    {event.title}
                  </h2>
                  <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                    <time dateTime={event.startsAt}>
                      {formatEventDateTime(locale, event.startsAt, event.timeZone)}
                    </time>
                    <span>{event.venue}</span>
                  </div>
                </div>
                <ChevronRightIcon aria-hidden="true" className="size-5 shrink-0 text-primary" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
