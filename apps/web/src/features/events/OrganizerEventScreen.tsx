import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useId, useState } from "react";
import type { OrganizerEvent } from "~/api/generated/types.gen";
import { formatInEventTime } from "~/shared/event-time";
import {
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  EyeIcon,
  PauseIcon,
  PlayIcon,
  SendIcon,
  TriangleAlertIcon,
  Undo2Icon,
} from "lucide-react";
import { motion } from "motion/react";
import { Reveal, easeOut } from "~/shared/motion";
import { LoadingRows, PageHeader, ScreenMessage, SectionHeading } from "~/shared/page";
import { Alert, AlertDescription } from "~/shared/ui/alert";
import { Badge } from "~/shared/ui/badge";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "~/shared/ui/input-group";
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
    <section>
      <PageHeader
        back={{ label: "All Events", to: "/staff", search: {} }}
        title="New Event"
        meta="A new Event starts as a private draft. Preview it, then publish it to share its link."
      />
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

  if (event.isPending) return <LoadingRows label="Loading Event…" />;
  if (event.isError || event.data === null) {
    return (
      <ScreenMessage
        icon={<TriangleAlertIcon />}
        title="Event"
        actions={
          <Link className={buttonVariants({ variant: "outline" })} to="/staff" search={{}}>
            Choose an Event
          </Link>
        }
      >
        <p role="alert">
          {event.data === null ? "This Event no longer exists." : "Couldn’t load the Event."}
        </p>
      </ScreenMessage>
    );
  }

  const saved = event.data;
  return (
    <section>
      <PageHeader
        back={{ label: "All Events", to: "/staff", search: {} }}
        title={saved.title || "Untitled Event"}
        meta={
          <>
            {formatInEventTime(saved.startsAt, saved.timeZone)} · {saved.venue}
          </>
        }
      />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <EventControls event={saved} dirty={dirty} onChanged={storeEvent} />
        <EventStatus event={saved} />
      </div>
      <SectionHeading className="mt-10 mb-4 border-t pt-8">Edit Event</SectionHeading>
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
  const published = event.status === "published";
  const share = event.capacity > 0 ? Math.min(1, event.reservedTicketCount / event.capacity) : 0;
  return (
    <dl
      className="grid grid-cols-2 gap-x-4 gap-y-4 rounded-2xl border bg-card p-4 lg:order-last"
      aria-label="Event status"
    >
      <div className="grid gap-1">
        <dt className="text-xs font-medium text-muted-foreground">Publication</dt>
        <dd>
          <Badge variant={published ? "default" : "outline"}>{publicationLabel(event)}</Badge>
        </dd>
      </div>
      <div className="grid gap-1">
        <dt className="text-xs font-medium text-muted-foreground">Bookings</dt>
        <dd className="text-sm font-medium">{bookingStateLabel(event)}</dd>
      </div>
      <div className="col-span-2 grid gap-1.5">
        <dt className="text-xs font-medium text-muted-foreground">Tickets reserved</dt>
        <dd className="grid gap-2">
          <span className="text-sm font-medium tabular">
            {event.reservedTicketCount} of {event.capacity}
          </span>
          <span aria-hidden="true" className="block h-1.5 overflow-hidden rounded-full bg-muted">
            <motion.span
              className="block h-full origin-left rounded-full bg-primary"
              initial={false}
              animate={{ scaleX: share }}
              transition={{ duration: 0.6, ease: easeOut }}
            />
          </span>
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
    <section
      className="grid content-start gap-4 rounded-2xl border bg-card p-4"
      aria-label="Publication and bookings"
    >
      <div className="flex flex-wrap gap-2">
        {!published && (
          <Button disabled={dirty || change.isPending} onClick={() => confirm("publish")}>
            <SendIcon aria-hidden="true" />
            {event.hasBeenPublished ? "Republish" : "Publish"}
          </Button>
        )}
        {published && event.bookingsPaused && (
          <Button disabled={change.isPending} onClick={() => change.mutate("resume")}>
            <PlayIcon aria-hidden="true" />
            Resume bookings
          </Button>
        )}
        {published && !event.bookingsPaused && (
          <Button
            variant="outline"
            disabled={change.isPending}
            onClick={() => change.mutate("pause")}
          >
            <PauseIcon aria-hidden="true" />
            Pause bookings
          </Button>
        )}
        <Link
          className={buttonVariants({ variant: "outline" })}
          to="/staff/events/$eventId/preview"
          params={{ eventId: event.id }}
        >
          <EyeIcon aria-hidden="true" />
          Preview guest page
        </Link>
        {published && !event.hasBookings && (
          <Button
            variant="ghost"
            className="text-muted-foreground"
            disabled={change.isPending}
            onClick={() => confirm("unpublish")}
          >
            <Undo2Icon aria-hidden="true" />
            Unpublish
          </Button>
        )}
      </div>

      {published && event.publicPath && <ShareLink path={event.publicPath} />}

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

      <p role="status" className="text-sm font-medium text-success empty:hidden">
        {done && (
          <motion.span
            key={done}
            className="flex items-center gap-1.5"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
          >
            <CheckIcon aria-hidden="true" className="size-4" />
            {actionDone[done]}
          </motion.span>
        )}
      </p>
      <Reveal show={problem !== null}>
        {problem && (
          <Alert variant="destructive">
            <AlertDescription>
              {actionProblemMessages[problem] ?? actionProblemMessages.failed}
            </AlertDescription>
          </Alert>
        )}
      </Reveal>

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
    <div className="grid gap-1.5">
      <label htmlFor={`${id}-link`} className="text-xs font-medium text-muted-foreground">
        Public link
      </label>
      <div className="flex gap-2">
        <InputGroup className="min-w-0 flex-1">
          <InputGroupInput
            id={`${id}-link`}
            className="text-sm"
            value={url}
            readOnly
            onFocus={(focus) => focus.target.select()}
          />
          <InputGroupAddon align="inline-end">
            <InputGroupButton
              size="sm"
              variant="secondary"
              onClick={() =>
                navigator.clipboard.writeText(url).then(
                  () => setCopied(true),
                  () => setCopied(false),
                )
              }
            >
              {copied ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
              Copy link
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
        <a
          href={path}
          target="_blank"
          rel="noreferrer"
          className={cn(buttonVariants({ variant: "ghost", size: "icon" }), "text-foreground")}
          aria-label="Open"
        >
          <ExternalLinkIcon aria-hidden="true" />
        </a>
      </div>
      <span role="status" className="text-xs text-muted-foreground empty:hidden">
        {copied === true && "Link copied."}
        {copied === false && "Couldn’t copy. Select the link instead."}
      </span>
    </div>
  );
}
