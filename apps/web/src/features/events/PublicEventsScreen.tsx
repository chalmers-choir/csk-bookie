import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowDownIcon, ChevronRightIcon } from "lucide-react";
import { client } from "~/api/client";
import { listPublicConcerts } from "~/api/generated/sdk.gen";
import { formatEventDateTime, guestMessages, type GuestLocale } from "~/shared/guest-locale";
import { Button, buttonVariants } from "~/shared/ui/button";
import detailPhoto from "./images/choir-detail.webp";
import stagePhoto from "./images/choir-stage.webp";

export function PublicEventsScreen({ locale }: { locale: GuestLocale }) {
  const t = guestMessages[locale];
  const eventsQuery = useQuery({
    queryKey: ["public-events"],
    queryFn: async ({ signal }) => {
      const result = await listPublicConcerts({ client, signal });
      if (!result.data) throw new Error("Could not load published events");
      return result.data;
    },
    retry: false,
  });

  return (
    <div className="pt-4 sm:pt-6">
      <section className="relative isolate flex min-h-[28rem] items-end overflow-hidden rounded-xl bg-[#191629] sm:min-h-[35rem]">
        <img
          className="absolute inset-0 -z-20 size-full object-cover object-center"
          src={stagePhoto}
          alt={t.concertStageAlt}
          fetchPriority="high"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 -z-10 bg-linear-to-t from-[#151126] via-[#151126]/65 via-34% to-transparent to-78%"
        />
        <div className="w-full px-6 pb-9 pt-36 text-white sm:px-12 sm:pb-12">
          <h1 className="display-title text-5xl sm:text-7xl">{t.concertHeadline}</h1>
          <p className="mt-3 max-w-md text-base text-white/90 sm:text-lg">{t.concertInvitation}</p>
          <a
            href="#concerts"
            className={buttonVariants({
              size: "lg",
              variant: "secondary",
              className: "mt-6 min-h-11 focus-visible:ring-white",
            })}
          >
            {t.seeConcerts} <ArrowDownIcon aria-hidden="true" />
          </a>
        </div>
      </section>

      <div className="mx-auto mt-10 max-w-4xl sm:mt-14">
        <section id="concerts" tabIndex={-1} aria-labelledby="concerts-heading">
          <h2 id="concerts-heading" className="display-title mb-5 text-4xl sm:text-5xl">
            {t.eventsHeading}
          </h2>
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
            <ul className="divide-y border-y">
              {eventsQuery.data.map((event) => (
                <li key={event.slug}>
                  <Link
                    className="group flex flex-col items-start justify-between gap-x-4 gap-y-3 px-4 py-5 text-foreground no-underline hover:bg-accent/55 sm:flex-row sm:items-center sm:px-5"
                    to="/events/$slug"
                    params={{ slug: event.slug }}
                    search={locale === "en" ? { lang: "en" } : {}}
                  >
                    <div className="grid min-w-0 gap-1.5">
                      <h3 className="display-title text-2xl group-hover:text-primary sm:text-3xl">
                        {event.title}
                      </h3>
                      <div className="grid text-sm text-muted-foreground [overflow-wrap:anywhere]">
                        {event.upcomingCount > 1 && (
                          <span>{t.upcomingPerformances(event.upcomingCount)}</span>
                        )}
                        <time dateTime={event.startsAt}>
                          {formatEventDateTime(locale, event.startsAt, event.timeZone)}
                        </time>
                        <span>{event.venue}</span>
                      </div>
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-accent px-3 py-2 text-sm font-semibold text-accent-foreground group-hover:bg-primary group-hover:text-primary-foreground">
                      {t.ticketsAndInfo}
                      <ChevronRightIcon aria-hidden="true" className="size-4" />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <figure className="mt-10 sm:mt-14">
          <img
            className="aspect-video w-full rounded-xl object-cover sm:aspect-[5/2]"
            src={detailPhoto}
            alt={t.concertSingersAlt}
            loading="lazy"
            width={1200}
            height={675}
          />
          <figcaption className="mt-3 text-xs text-muted-foreground">
            {t.concertPhotoCredit}{" "}
            <a className="text-inherit" href="https://unsplash.com/@buzunov.photoart">
              Olek Buzunov / Unsplash
            </a>
          </figcaption>
        </figure>
      </div>
    </div>
  );
}
