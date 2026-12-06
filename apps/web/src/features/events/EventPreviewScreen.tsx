import { useState } from "react";
import { client } from "~/api/client";
import { publishPerformances } from "~/api/generated/sdk.gen";
import type { OrganizerEvent } from "~/api/generated/types.gen";
import { formatInEventTime } from "~/shared/event-time";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeftIcon, EyeIcon, LanguagesIcon, TriangleAlertIcon } from "lucide-react";
import { type GuestLocale, guestMessages } from "~/shared/guest-locale";
import { ScreenMessage } from "~/shared/page";
import { Ticket, TicketTear } from "~/shared/ticket";
import { Button, buttonVariants } from "~/shared/ui/button";
import { bookingStateHeading } from "~/features/bookings/GuestBooking";
import { EventDetails, GuestEventLayout } from "./EventDetails";
import { GuestEventSkeleton } from "./PublicEventScreen";
import { organizerEventPreviewQuery, organizerEventsQuery } from "./staff-events";

/** The guest layout for an Event in any state, visible only to signed-in Organizers. */
export function EventPreviewScreen({ eventId, locale }: { eventId: string; locale: GuestLocale }) {
  const preview = useQuery(organizerEventPreviewQuery(eventId));
  const events = useQuery(organizerEventsQuery);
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
  const concertId = events.data?.find((show) => show.id === eventId)?.concertId;
  const performances = events.data?.filter((show) => show.concertId === concertId) ?? [];

  const bookingHeading = bookingStateHeading(event.bookingState, t);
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
            This is how guests see the Event page. Only Organizers can open this preview, and
            booking is turned off here.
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
      {concertId && performances.length > 1 && (
        <PreviewPerformances
          concertId={concertId}
          performances={performances}
          eventId={eventId}
          locale={locale}
        />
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
          programme={<EventDetails event={event} locale={locale} />}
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

function PreviewPerformances({
  concertId,
  performances,
  eventId,
  locale,
}: {
  concertId: string;
  performances: OrganizerEvent[];
  eventId: string;
  locale: GuestLocale;
}) {
  const [checked, setChecked] = useState<string[]>([]);
  const queryClient = useQueryClient();
  const ready = checked.filter((id) =>
    performances.some((show) => show.id === id && show.status === "draft"),
  );
  const publish = useMutation({
    mutationFn: async () => {
      const result = await publishPerformances({
        client,
        path: { concertId },
        body: { performanceIds: ready },
      });
      if (!result.data) {
        throw new Error(
          result.error?.code === "EVENT_COPY_REQUIRED"
            ? "Add a title and description before publishing."
            : "Couldn’t publish the selected Performances. Try again.",
        );
      }
    },
    onSuccess: async () => {
      setChecked([]);
      await queryClient.invalidateQueries({ queryKey: organizerEventsQuery.queryKey });
    },
  });
  return (
    <section className="mt-5 grid gap-3 rounded-xl border p-4" aria-label="Preview Performances">
      <h2 className="font-semibold">Performances</h2>
      <ul className="grid gap-2 text-sm">
        {performances.map((show) => (
          <li key={show.id} className="flex flex-wrap items-center gap-3">
            <Link
              to="/staff/events/$eventId/preview"
              params={{ eventId: show.id }}
              search={{ lang: locale === "en" ? "en" : undefined }}
              aria-current={show.id === eventId ? "page" : undefined}
              className="underline"
            >
              {formatInEventTime(show.startsAt, show.timeZone)} · {show.venue}
            </Link>
            {show.status === "published" ? (
              "Published"
            ) : (
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={checked.includes(show.id)}
                  onChange={({ target }) =>
                    setChecked((ids) =>
                      target.checked ? [...ids, show.id] : ids.filter((id) => id !== show.id),
                    )
                  }
                />
                Publish
              </label>
            )}
          </li>
        ))}
      </ul>
      {performances.some((show) => show.status === "draft") && (
        <Button
          className="justify-self-start"
          disabled={!ready.length || publish.isPending}
          onClick={() => publish.mutate()}
        >
          Publish selected Performances
        </Button>
      )}
      {publish.isError && <p role="alert">{publish.error.message}</p>}
      {publish.isSuccess && <p role="status">Selected Performances published.</p>}
    </section>
  );
}
