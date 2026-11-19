import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect } from "react";
import { client } from "~/api/client";
import { getPublicEvent } from "~/api/generated/sdk.gen";
import { GuestBooking } from "~/features/bookings/GuestBooking";
import { LanguagesIcon, RotateCwIcon, TicketXIcon, WifiOffIcon } from "lucide-react";
import { EventDetails, GuestEventLayout } from "./EventDetails";
import { Button, buttonVariants } from "~/shared/ui/button";
import { Skeleton } from "~/shared/ui/skeleton";
import { guestMessages, type GuestLocale } from "~/shared/guest-locale";
import { ScreenMessage } from "~/shared/page";

interface EventScreenProps {
  slug: string;
  locale: GuestLocale;
}

function publicEventKey(slug: string) {
  return ["public-event", slug] as const;
}

async function queryPublicEvent(slug: string, signal: AbortSignal) {
  const result = await getPublicEvent({ client, path: { slug }, signal });
  if (result.response?.status === 404 && result.error?.code === "EVENT_NOT_FOUND") return null;
  if (!result.data) throw new Error("Could not load the event");
  return result.data;
}

/** Keeps the document language in step with the guest UI for screen readers and hyphenation. */
function useDocumentLanguage(locale: GuestLocale) {
  useEffect(() => {
    const previous = document.documentElement.lang;
    document.documentElement.lang = locale;
    return () => {
      document.documentElement.lang = previous;
    };
  }, [locale]);
}

function LanguageSwitch({ slug, locale }: EventScreenProps) {
  const t = guestMessages[locale];
  const target = locale === "sv" ? "en" : "sv";
  return (
    <nav aria-label={t.languageNav}>
      <Link
        className={buttonVariants({ variant: "ghost", size: "sm" })}
        to="/events/$slug"
        params={{ slug }}
        search={target === "en" ? { lang: "en" } : {}}
        replace
        lang={target}
        hrefLang={target}
      >
        <LanguagesIcon aria-hidden="true" />
        {t.switchLanguage}
      </Link>
    </nav>
  );
}

export function PublicEventScreen({ slug, locale }: EventScreenProps) {
  const t = guestMessages[locale];
  useDocumentLanguage(locale);
  const queryClient = useQueryClient();
  const eventQuery = useQuery({
    queryKey: publicEventKey(slug),
    queryFn: ({ signal }) => queryPublicEvent(slug, signal),
    retry: false,
  });

  if (eventQuery.isPending) return <GuestEventSkeleton label={t.loadingEvent} />;

  // A failed background refetch keeps the last Event so an in-progress Booking or receipt survives.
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

  const event = eventQuery.data;
  if (!event) {
    return (
      <ScreenMessage icon={<TicketXIcon />} title={t.unavailableTitle}>
        {t.unavailableBody}
      </ScreenMessage>
    );
  }

  return (
    <GuestEventLayout
      toolbar={<LanguageSwitch slug={slug} locale={locale} />}
      programme={<EventDetails event={event} locale={locale} />}
      ticket={
        <GuestBooking
          event={event}
          locale={locale}
          t={t}
          onUnavailable={() =>
            void queryClient.invalidateQueries({ queryKey: publicEventKey(slug) })
          }
        />
      }
    />
  );
}

export function GuestEventSkeleton({ label }: { label: string }) {
  return (
    <div className="grid items-start gap-10 pt-16 sm:pt-26 lg:grid-cols-[minmax(0,1fr)_24rem] lg:gap-16">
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
