import { useQuery } from "@tanstack/react-query";
import { client } from "~/api/client";
import { getPublicConcert } from "~/api/generated/sdk.gen";
import { bookingStateHeading, GuestBooking } from "~/features/bookings/GuestBooking";
import { RotateCwIcon, TicketXIcon, WifiOffIcon } from "lucide-react";
import { EventDetails, GuestEventLayout } from "./EventDetails";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import type { PublicConcert } from "~/api/generated/types.gen";
import { Button, buttonVariants } from "~/shared/ui/button";
import { Skeleton } from "~/shared/ui/skeleton";
import { formatEventDateTime, guestMessages, type GuestLocale } from "~/shared/guest-locale";
import { ScreenMessage } from "~/shared/page";

interface EventScreenProps {
  slug: string;
  performance?: string;
  locale: GuestLocale;
}

function publicEventKey(slug: string) {
  return ["public-event", slug] as const;
}

async function queryPublicEvent(slug: string, signal: AbortSignal) {
  const result = await getPublicConcert({ client, path: { slug }, signal });
  if (result.response?.status === 404 && result.error?.code === "EVENT_NOT_FOUND") return null;
  if (!result.data) throw new Error("Could not load the event");
  return result.data;
}

export function PublicEventScreen({ slug, performance, locale }: EventScreenProps) {
  const t = guestMessages[locale];
  const [switchedConcert, setSwitchedConcert] = useState<string>();
  const eventQuery = useQuery({
    queryKey: publicEventKey(slug),
    queryFn: ({ signal }) => queryPublicEvent(slug, signal),
    retry: false,
  });

  if (eventQuery.isPending) return <GuestEventSkeleton label={t.loadingEvent} />;

  if (eventQuery.isError && eventQuery.data === undefined) {
    return (
      <ScreenMessage
        icon={<WifiOffIcon />}
        title={t.loadFailedTitle}
        actions={
          <Button
            type="button"
            disabled={eventQuery.isFetching}
            onClick={() => void eventQuery.refetch()}
          >
            <RotateCwIcon
              aria-hidden="true"
              className={eventQuery.isFetching ? "animate-spin" : ""}
            />
            {eventQuery.isFetching ? t.retrying : t.retry}
          </Button>
        }
      >
        <p role="alert">{t.loadFailedBody}</p>
      </ScreenMessage>
    );
  }

  const concert = eventQuery.data;
  if (!concert) {
    return (
      <ScreenMessage icon={<TicketXIcon />} title={t.unavailableTitle}>
        {t.unavailableBody}
      </ScreenMessage>
    );
  }

  const upcoming = concert.performances.filter((show) => !show.started);
  const requested = performance ?? (slug === concert.slug ? undefined : slug);
  const selection = upcoming.find((show) => show.slug === requested);
  const unavailable = Boolean(requested && !selection);
  const active = selection ?? (!requested && upcoming.length === 1 ? upcoming[0] : undefined);
  const showPicker = upcoming.length > 1 || (unavailable && upcoming.length > 0);
  const details = active ?? upcoming[0] ?? concert.performances.at(-1);
  if (!details) return null;

  return (
    <GuestEventLayout
      programme={
        <div className="grid gap-8">
          <EventDetails event={details} locale={locale} showPerformance={!showPicker} />
          {unavailable && upcoming.length > 0 && (
            <p className="rounded-xl border bg-card p-4" role="status">
              {t.performanceUnavailable}
            </p>
          )}
          {showPicker && (
            <PerformancePicker
              concert={concert}
              upcoming={upcoming}
              selected={active?.slug}
              locale={locale}
              onSelect={() => setSwitchedConcert(concert.slug)}
            />
          )}
        </div>
      }
      ticket={
        active ? (
          <GuestBooking
            key={active.slug}
            event={active}
            locale={locale}
            t={t}
            freshSelection={switchedConcert === concert.slug}
          />
        ) : upcoming.length === 0 ? (
          <p className="rounded-xl border bg-card p-4">{t.pastEvent}</p>
        ) : null
      }
    />
  );
}

function PerformancePicker({
  concert,
  upcoming,
  selected,
  locale,
  onSelect,
}: {
  concert: PublicConcert;
  upcoming: PublicConcert["performances"];
  selected?: string;
  locale: GuestLocale;
  onSelect: () => void;
}) {
  const t = guestMessages[locale];
  return (
    <section aria-label={t.choosePerformance}>
      <h2 className="display-title mb-3 text-3xl">{t.choosePerformance}</h2>
      <ul className="grid gap-2">
        {upcoming.map((show) => (
          <li key={show.slug}>
            <Link
              to="/events/$slug"
              params={{ slug: concert.slug }}
              search={{ performance: show.slug, lang: locale === "en" ? "en" : undefined }}
              onClick={() => {
                if (show.slug !== selected) onSelect();
              }}
              aria-current={selected === show.slug ? "true" : undefined}
              className={buttonVariants({
                variant: selected === show.slug ? "default" : "outline",
                className:
                  "h-auto min-h-16 w-full flex-wrap justify-between gap-2 px-4 py-3 text-left whitespace-normal",
              })}
            >
              <span>
                <time className="block" dateTime={show.startsAt}>
                  {formatEventDateTime(locale, show.startsAt, show.timeZone)}
                </time>
                <span className="block font-normal">{show.venue}</span>
              </span>
              <span>
                {show.bookingState === "not_yet_open" && show.bookingOpensAt
                  ? t.bookingOpensAt(
                      formatEventDateTime(locale, show.bookingOpensAt, show.timeZone),
                    )
                  : bookingStateHeading(show.bookingState, t)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function GuestEventSkeleton({ label }: { label: string }) {
  return (
    <div className="grid items-start gap-10 pt-8 sm:pt-10 lg:grid-cols-[minmax(0,1fr)_24rem] lg:gap-16">
      <p role="status" className="sr-only">
        {label}
      </p>
      <div className="grid gap-4">
        <Skeleton className="h-14 w-4/5" />
        <Skeleton className="h-14 w-3/5" />
        <Skeleton className="mt-2 h-5 w-full max-w-xl" />
        <Skeleton className="h-5 w-2/3 max-w-md" />
        <Skeleton className="mt-4 h-16 w-full" />
      </div>
      <Skeleton className="h-80 w-full rounded-2xl" />
    </div>
  );
}
