import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeftIcon, EyeIcon, LanguagesIcon, TriangleAlertIcon } from "lucide-react";
import { type GuestLocale, formatEventDateTime, guestMessages } from "~/shared/guest-locale";
import { ScreenMessage } from "~/shared/page";
import { Ticket, TicketTear } from "~/shared/ticket";
import { buttonVariants } from "~/shared/ui/button";
import { cn } from "~/shared/utils";
import { bookingStateHeading } from "~/features/bookings/GuestBooking";
import { Directions, EventDetails, GuestEventLayout, Poster } from "./EventDetails";
import { guestPerformance } from "./guest-performance";
import { GuestEventSkeleton } from "./PublicEventScreen";
import { organizerEventPreviewQuery, organizerEventQuery } from "./staff-events";

/** The guest layout for an Event in any state, visible only to signed-in Organizers. */
export function EventPreviewScreen({ eventId, locale }: { eventId: string; locale: GuestLocale }) {
  const preview = useQuery(organizerEventPreviewQuery(eventId));
  const organizer = useQuery(organizerEventQuery(eventId));
  const [selected, setSelected] = useState<string>();
  const t = guestMessages[locale];

  if (preview.isPending) return <GuestEventSkeleton label="Loading preview…" />;
  if (preview.isError || preview.data === null) {
    return (
      <ScreenMessage
        icon={<TriangleAlertIcon />}
        title="Preview"
        actions={
          <Link className={buttonVariants({ variant: "outline" })} to="/staff" search={{}}>
            Choose an Event
          </Link>
        }
      >
        <p role="alert">
          {preview.data === null ? "This Event no longer exists." : "Couldn’t load the preview."}
        </p>
      </ScreenMessage>
    );
  }

  const event = preview.data;
  const drafts = new Set(
    organizer.data?.performances.filter((show) => show.status === "draft").map(({ id }) => id),
  );
  const shown =
    event.performances.find((show) => show.id === selected) ??
    event.performances.find((show) => !show.started) ??
    event.performances.at(-1);
  const bookingHeading = shown ? bookingStateHeading(shown.bookingState, t) : t.pastEvent;
  const target = locale === "sv" ? "en" : "sv";

  return (
    <>
      <div
        role="alert"
        className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-primary/20 bg-accent px-4 py-3 text-sm text-accent-foreground"
      >
        <EyeIcon aria-hidden="true" className="size-4 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">Private preview</p>
          <p className="text-accent-foreground/80">
            This is how guests see the Event page, including drafts they can’t see yet. Only
            Organizers can open this preview, and booking is turned off here.
          </p>
        </div>
        <Link
          className={buttonVariants({ variant: "outline", size: "sm" })}
          to="/staff/events/$eventId"
          params={{ eventId }}
        >
          <ArrowLeftIcon aria-hidden="true" />
          Back to the Event
        </Link>
      </div>
      {event.performances.length > 1 && (
        <nav aria-label="Performance to preview" className="mt-4 flex flex-wrap gap-2">
          {event.performances.map((show) => (
            <button
              key={show.id}
              type="button"
              aria-pressed={show.id === shown?.id}
              onClick={() => setSelected(show.id)}
              className={cn(
                buttonVariants({
                  variant: show.id === shown?.id ? "default" : "outline",
                  size: "sm",
                }),
                drafts.has(show.id) && show.id !== shown?.id && "border-dashed",
              )}
            >
              {formatEventDateTime(locale, show.startsAt, show.timeZone)}
              {drafts.has(show.id) && " (draft)"}
            </button>
          ))}
        </nav>
      )}
      <div lang={locale}>
        <GuestEventLayout
          toolbar={
            <nav aria-label={t.languageNav}>
              <Link
                className={buttonVariants({ variant: "ghost", size: "sm" })}
                to="/staff/events/$eventId/preview"
                params={{ eventId }}
                search={target === "en" ? { lang: "en" } : {}}
                replace
                lang={target}
                hrefLang={target}
              >
                <LanguagesIcon aria-hidden="true" />
                {t.switchLanguage}
              </Link>
            </nav>
          }
          programme={
            shown ? (
              <div className="grid gap-8">
                <EventDetails event={guestPerformance(event, shown)} locale={locale} />
                <Directions performances={[shown]} locale={locale} />
                <Poster event={event} locale={locale} />
              </div>
            ) : (
              <p className="rounded-xl border bg-card p-4">
                This Event has no performances yet. Add one to see the full guest page.
              </p>
            )
          }
          ticket={
            <section aria-label={bookingHeading}>
              <Ticket notch="4.5rem" className="opacity-90">
                <div className="flex h-18 items-center px-6">
                  <h2 className="display-title text-[1.6rem] leading-tight">{bookingHeading}</h2>
                </div>
                <TicketTear />
                <div className="grid gap-3 px-6 pt-5 pb-6" aria-hidden="true">
                  <div className="h-9 rounded-3xl bg-input/50" />
                  <div className="h-9 rounded-3xl bg-input/50" />
                  <div className="h-9 w-36 rounded-3xl bg-input/50" />
                  <div className="mt-2 h-11 rounded-4xl bg-primary/25" />
                </div>
              </Ticket>
            </section>
          }
        />
      </div>
    </>
  );
}
