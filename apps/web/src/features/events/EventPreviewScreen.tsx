import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type GuestLocale, guestMessages } from "~/shared/guest-locale";
import { Alert, AlertDescription, AlertTitle } from "~/shared/ui/alert";
import { EventDetails } from "./PublicEventScreen";
import { organizerEventPreviewQuery } from "./staff-events";

/** The guest layout for an Event in any state, visible only to signed-in Organizers. */
export function EventPreviewScreen({ eventId, locale }: { eventId: string; locale: GuestLocale }) {
  const preview = useQuery(organizerEventPreviewQuery(eventId));
  const t = guestMessages[locale];

  if (preview.isPending) return <p role="status">Loading preview…</p>;
  if (preview.isError || preview.data === null) {
    return (
      <section className="notice">
        <h1>Preview</h1>
        <Alert className="mt-4 max-w-lg" variant="destructive">
          <AlertDescription>
            {preview.data === null ? "This Event no longer exists." : "Couldn’t load the preview."}{" "}
            <Link to="/staff" search={{}}>
              Choose an Event
            </Link>
          </AlertDescription>
        </Alert>
      </section>
    );
  }

  const event = preview.data;
  const bookingHeading =
    event.bookingState === "open"
      ? t.bookTickets
      : event.bookingState === "not_yet_open"
        ? t.bookingOpensSoon
        : event.bookingState === "sold_out"
          ? t.soldOut
          : t.bookingClosed;
  const target = locale === "sv" ? "en" : "sv";

  return (
    <>
      <Alert className="mt-6">
        <AlertTitle>Private preview</AlertTitle>
        <AlertDescription>
          This is how guests see the Event page. Only Organizers can open this preview, and booking
          is turned off here.{" "}
          <Link to="/staff/events/$eventId" params={{ eventId }}>
            Back to the Event
          </Link>
        </AlertDescription>
      </Alert>
      <nav className="language-switch" aria-label={t.languageNav}>
        <Link
          to="/staff/events/$eventId/preview"
          params={{ eventId }}
          search={target === "en" ? { lang: "en" } : {}}
          replace
          lang={target}
          hrefLang={target}
        >
          {t.switchLanguage}
        </Link>
      </nav>
      <div lang={locale}>
        <EventDetails event={event} locale={locale} />
        <section className="guest-booking" aria-label={bookingHeading}>
          <h2>{bookingHeading}</h2>
        </section>
      </div>
    </>
  );
}
