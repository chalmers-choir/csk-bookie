import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useId, useState } from "react";
import type { OrganizerEvent } from "~/api/generated/types.gen";
import { formatInEventTime } from "~/shared/event-time";
import { Alert, AlertDescription } from "~/shared/ui/alert";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "~/shared/ui/alert-dialog";
import { Button, buttonVariants } from "~/shared/ui/button";
import { cn } from "~/shared/utils";
import { Input } from "~/shared/ui/input";
import { bookingStateLabel, publicationLabel } from "./event-status";
import { EventDraftForm } from "./EventDraftForm";
import {
  changeEventState,
  type EventAction,
  type EventChangeOutcome,
  organizerEventQuery,
  organizerEventsQuery,
} from "./staff-events";

type ActionProblem = Extract<EventChangeOutcome, { problem: string }>["problem"] | "failed";

const actionProblemMessages: Partial<Record<ActionProblem, string>> = {
  EVENT_COPY_REQUIRED: "Add a title and description before publishing.",
  EVENT_HAS_BOOKINGS:
    "This Event has a Booking now, so it stays public. Pause bookings to stop new ones.",
  EVENT_NOT_PUBLISHED: "Publish the Event before pausing or resuming bookings.",
  EVENT_NOT_FOUND: "This Event no longer exists.",
  failed: "The request failed. Check your connection and try again.",
};

const actionDone: Record<EventAction, string> = {
  publish: "Published.",
  unpublish: "Unpublished. Guests opening the link see that the Event is unavailable.",
  pause: "Bookings paused. The Event page stays public and shows that booking is closed.",
  resume: "Bookings resumed.",
};

/** Keeps the cached Event list and detail in step with a server answer. */
function useStoreEvent() {
  const queryClient = useQueryClient();
  return useCallback(
    (event: OrganizerEvent) => {
      queryClient.setQueryData(organizerEventQuery(event.id).queryKey, event);
      void queryClient.invalidateQueries({ queryKey: organizerEventsQuery.queryKey, exact: true });
    },
    [queryClient],
  );
}

export function NewEventScreen() {
  const navigate = useNavigate();
  const storeEvent = useStoreEvent();
  return (
    <section className="notice organizer-event">
      <p>
        <Link to="/staff" search={{}}>
          All Events
        </Link>
      </p>
      <h1>New Event</h1>
      <p className="text-muted-foreground">
        A new Event starts as a private draft. Preview it, then publish it to share its link.
      </p>
      <EventDraftForm
        event={null}
        onSaved={(event) => {
          storeEvent(event);
          void navigate({ to: "/staff/events/$eventId", params: { eventId: event.id } });
        }}
      />
    </section>
  );
}

export function OrganizerEventScreen({ eventId }: { eventId: string }) {
  const event = useQuery(organizerEventQuery(eventId));
  const storeEvent = useStoreEvent();
  const [dirty, setDirty] = useState(false);

  if (event.isPending) return <p role="status">Loading Event…</p>;
  if (event.isError || event.data === null) {
    return (
      <section className="notice">
        <h1>Event</h1>
        <Alert className="mt-4 max-w-lg" variant="destructive">
          <AlertDescription>
            {event.data === null ? "This Event no longer exists." : "Couldn’t load the Event."}{" "}
            <Link to="/staff" search={{}}>
              Choose an Event
            </Link>
          </AlertDescription>
        </Alert>
      </section>
    );
  }

  const saved = event.data;
  return (
    <section className="notice organizer-event">
      <p>
        <Link to="/staff" search={{}}>
          All Events
        </Link>
      </p>
      <h1>{saved.title || "Untitled Event"}</h1>
      <p>
        {formatInEventTime(saved.startsAt, saved.timeZone)} · {saved.venue}
      </p>
      <EventStatus event={saved} />
      <EventControls event={saved} dirty={dirty} onChanged={storeEvent} />
      <h2 className="mt-10">Edit Event</h2>
      <EventDraftForm
        event={saved}
        onSaved={storeEvent}
        onStale={() => void event.refetch()}
        onDirtyChange={setDirty}
      />
    </section>
  );
}

function EventStatus({ event }: { event: OrganizerEvent }) {
  return (
    <dl className="event-status" aria-label="Event status">
      <div>
        <dt>Publication</dt>
        <dd>{publicationLabel(event)}</dd>
      </div>
      <div>
        <dt>Bookings</dt>
        <dd>{bookingStateLabel(event)}</dd>
      </div>
      <div>
        <dt>Tickets reserved</dt>
        <dd>
          {event.reservedTicketCount} of {event.capacity}
        </dd>
      </div>
    </dl>
  );
}

function EventControls({
  event,
  dirty,
  onChanged,
}: {
  event: OrganizerEvent;
  dirty: boolean;
  onChanged: (event: OrganizerEvent) => void;
}) {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState<"publish" | "unpublish" | null>(null);
  // Keeps the dialog copy steady while it animates closed.
  const [dialogAction, setDialogAction] = useState<"publish" | "unpublish">("publish");
  function confirm(action: "publish" | "unpublish") {
    setDialogAction(action);
    setConfirming(action);
  }
  const [problem, setProblem] = useState<ActionProblem | null>(null);
  const [done, setDone] = useState<EventAction | null>(null);

  const change = useMutation({
    mutationFn: (action: EventAction) => changeEventState(event.id, action),
    retry: false,
    onSuccess: (outcome, action) => {
      if ("event" in outcome) {
        setProblem(null);
        setDone(action);
        onChanged(outcome.event);
        return;
      }
      setDone(null);
      setProblem(outcome.problem);
      // The Event changed under the Organizer, such as a first Booking racing an unpublish.
      void queryClient.invalidateQueries({ queryKey: organizerEventQuery(event.id).queryKey });
    },
    onError: () => {
      setDone(null);
      setProblem("failed");
    },
    onSettled: () => setConfirming(null),
  });

  const published = event.status === "published";
  return (
    <section className="mt-6 grid max-w-2xl gap-4" aria-label="Publication and bookings">
      {published && event.publicPath && <ShareLink path={event.publicPath} />}

      <div className="flex flex-wrap gap-2">
        <Link
          className={cn(buttonVariants({ variant: "outline" }), "no-underline")}
          to="/staff/events/$eventId/preview"
          params={{ eventId: event.id }}
        >
          Preview guest page
        </Link>
        {!published && (
          <Button disabled={dirty || change.isPending} onClick={() => confirm("publish")}>
            {event.hasBeenPublished ? "Republish" : "Publish"}
          </Button>
        )}
        {published && !event.hasBookings && (
          <Button
            variant="outline"
            disabled={change.isPending}
            onClick={() => confirm("unpublish")}
          >
            Unpublish
          </Button>
        )}
        {published && !event.bookingsPaused && (
          <Button
            variant="outline"
            disabled={change.isPending}
            onClick={() => change.mutate("pause")}
          >
            Pause bookings
          </Button>
        )}
        {published && event.bookingsPaused && (
          <Button disabled={change.isPending} onClick={() => change.mutate("resume")}>
            Resume bookings
          </Button>
        )}
      </div>

      {!published && dirty && (
        <p className="text-sm text-muted-foreground">Save your changes before publishing.</p>
      )}
      {published && event.hasBookings && (
        <p className="text-sm text-muted-foreground">
          This Event has Bookings, so it stays public and can’t be unpublished. Pause bookings to
          stop new ones. Existing Bookings and Tickets stay valid.
        </p>
      )}
      {published && event.bookingsPaused && (
        <p className="text-sm text-muted-foreground">
          Resuming lets guests book again only while the booking window is open and places are left.
        </p>
      )}

      <p role="status" className="text-sm">
        {done && actionDone[done]}
      </p>
      {problem && (
        <Alert variant="destructive">
          <AlertDescription>
            {actionProblemMessages[problem] ?? actionProblemMessages.failed}
          </AlertDescription>
        </Alert>
      )}

      <AlertDialog
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open && !change.isPending) setConfirming(null);
        }}
      >
        <AlertDialogContent>
          {dialogAction === "publish" ? (
            <AlertDialogHeader>
              <AlertDialogTitle>Publish {event.title || "this Event"}?</AlertDialogTitle>
              <AlertDialogDescription>
                Anyone with the link can view and book it.
                {event.hasBeenPublished
                  ? ` It returns at the same link, /events/${event.slug}.`
                  : ` The link /events/${event.slug} and the currency ${event.currency} are fixed from now on.`}
              </AlertDialogDescription>
            </AlertDialogHeader>
          ) : (
            <AlertDialogHeader>
              <AlertDialogTitle>Unpublish {event.title}?</AlertDialogTitle>
              <AlertDialogDescription>
                It returns to draft. Guests opening the link see that the Event is unavailable. You
                can republish it at the same link.
              </AlertDialogDescription>
            </AlertDialogHeader>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={change.isPending}>Cancel</AlertDialogCancel>
            <Button
              disabled={change.isPending}
              onClick={() => confirming && change.mutate(confirming)}
            >
              {dialogAction === "publish"
                ? event.hasBeenPublished
                  ? "Republish"
                  : "Publish"
                : "Unpublish"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

function ShareLink({ path }: { path: string }) {
  const id = useId();
  const url = `${window.location.origin}${path}`;
  const [copied, setCopied] = useState<boolean | null>(null);
  return (
    <div className="grid gap-2">
      <label htmlFor={`${id}-link`} className="text-sm font-medium">
        Public link
      </label>
      <div className="flex flex-wrap gap-2">
        <Input
          id={`${id}-link`}
          className="max-w-md flex-1"
          value={url}
          readOnly
          onFocus={(focus) => focus.target.select()}
        />
        <Button
          variant="outline"
          onClick={() =>
            navigator.clipboard.writeText(url).then(
              () => setCopied(true),
              () => setCopied(false),
            )
          }
        >
          Copy link
        </Button>
        <a href={path} target="_blank" rel="noreferrer" className="self-center text-sm">
          Open
        </a>
      </div>
      <span role="status" className="text-sm">
        {copied === true && "Link copied."}
        {copied === false && "Couldn’t copy. Select the link instead."}
      </span>
    </div>
  );
}
