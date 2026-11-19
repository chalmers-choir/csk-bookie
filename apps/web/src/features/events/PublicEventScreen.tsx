import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect } from "react";
import { client } from "~/api/client";
import { getPublicEvent } from "~/api/generated/sdk.gen";
import type { GetPublicEventResponse as PublicEvent } from "~/api/generated/types.gen";
import { GuestBooking } from "~/features/bookings/GuestBooking";
import { Alert, AlertDescription } from "~/shared/ui/alert";
import { Button } from "~/shared/ui/button";
import {
  formatEventDateTime,
  formatMoney,
  guestMessages,
  type GuestLocale,
} from "~/shared/guest-locale";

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

/** The guest-facing Event article, shared by the public page and the Organizer preview. */
export function EventDetails({ event, locale }: { event: PublicEvent; locale: GuestLocale }) {
  const t = guestMessages[locale];
  return (
    <article className="event">
      {/* Organizer-supplied copy is shown as entered in every UI language. */}
      <div className="event-programme">
        <h1>{event.title}</h1>
        <p>{event.description}</p>
      </div>
      <dl className="event-details">
        <div>
          <dt>{t.when}</dt>
          <dd>
            <time dateTime={event.startsAt}>
              {formatEventDateTime(locale, event.startsAt, event.timeZone)}
            </time>
          </dd>
        </div>
        <div>
          <dt>{t.where}</dt>
          <dd>{event.venue}</dd>
        </div>
        <div>
          <dt>{t.doorPrice}</dt>
          <dd>
            {event.doorPriceMinor === 0
              ? t.freeAdmission
              : formatMoney(locale, event.doorPriceMinor, event.currency)}
          </dd>
        </div>
      </dl>
    </article>
  );
}

function LanguageSwitch({ slug, locale }: EventScreenProps) {
  const t = guestMessages[locale];
  const target = locale === "sv" ? "en" : "sv";
  return (
    <nav className="language-switch" aria-label={t.languageNav}>
      <Link
        to="/events/$slug"
        params={{ slug }}
        search={target === "en" ? { lang: "en" } : {}}
        replace
        lang={target}
        hrefLang={target}
      >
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

  if (eventQuery.isPending)
    return (
      <p className="notice" role="status">
        {t.loadingEvent}
      </p>
    );

  // A failed background refetch keeps the last Event so an in-progress Booking or receipt survives.
  if (eventQuery.isError && eventQuery.data === undefined) {
    return (
      <section className="notice">
        <h1>{t.loadFailedTitle}</h1>
        <Alert className="mt-4 max-w-lg" variant="destructive">
          <AlertDescription>{t.loadFailedBody}</AlertDescription>
        </Alert>
        <Button
          className="mt-4"
          type="button"
          disabled={eventQuery.isFetching}
          onClick={() => void eventQuery.refetch()}
        >
          {eventQuery.isFetching ? t.retrying : t.retry}
        </Button>
      </section>
    );
  }

  const event = eventQuery.data;
  if (!event) {
    return (
      <section className="notice">
        <h1>{t.unavailableTitle}</h1>
        <p>{t.unavailableBody}</p>
      </section>
    );
  }

  return (
    <>
      <LanguageSwitch slug={slug} locale={locale} />
      <EventDetails event={event} locale={locale} />
      <GuestBooking
        event={event}
        locale={locale}
        t={t}
        onUnavailable={() => void queryClient.invalidateQueries({ queryKey: publicEventKey(slug) })}
      />
    </>
  );
}
