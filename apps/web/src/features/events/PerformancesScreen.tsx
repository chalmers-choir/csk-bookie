import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  CalendarPlusIcon,
  CopyPlusIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  SendIcon,
  TicketIcon,
  Trash2Icon,
  Undo2Icon,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useId, useRef, useState } from "react";
import type { OrganizerEvent, OrganizerPerformance } from "~/api/generated/types.gen";
import { staffDataKey } from "~/auth/staff-session";
import { easeOut, Reveal } from "~/shared/motion";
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
import {
  DateStub,
  formatShowDate,
  formatShowTime,
  HouseFill,
  ShareLink,
  StatusChip,
} from "./admin-ui";
import { newPerformance, type PerformanceValues, performanceValuesFrom } from "./event-draft";
import { useOrganizerEvent } from "./EventLayout";
import { performanceExplainer } from "./event-status";
import { PerformanceForm } from "./PerformanceForm";
import {
  changePerformance,
  type PerformanceAction,
  type PerformanceProblem,
  problemMessages,
  publishSelected,
  removePerformance,
  storeEvent,
  storePerformance,
} from "./staff-events";

type Confirmable =
  | { kind: "publish" | "unpublish" | "delete"; show: OrganizerPerformance }
  | { kind: "publish-drafts"; shows: OrganizerPerformance[] };

const done: Record<PerformanceAction | "delete" | "publish-drafts", string> = {
  publish: "Published. Guests can see it at the Event link.",
  unpublish: "Unpublished. Guests no longer see it.",
  pause: "Bookings paused. Existing tickets stay valid.",
  resume: "Bookings resumed.",
  delete: "Performance deleted.",
  "publish-drafts": "Drafts published. Guests can see them at the Event link.",
};

/** The Event's running order: every Performance with its sales, state and next action. */
export function PerformancesScreen({ eventId }: { eventId: string }) {
  const event = useOrganizerEvent(eventId).data;
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState<PerformanceValues | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<Confirmable | null>(null);
  // Keeps the dialog copy steady while it animates closed.
  const [dialog, setDialog] = useState<Confirmable | null>(null);
  const [notice, setNotice] = useState<{ text: string; problem: boolean } | null>(null);
  const addHeading = useRef<HTMLHeadingElement>(null);

  const act = useMutation({
    mutationFn: async (
      request: { action: PerformanceAction; show: OrganizerPerformance } | Confirmable,
    ) => {
      if ("action" in request) return changePerformance(request.show.id, request.action);
      if (request.kind === "delete") return removePerformance(request.show.id);
      if (request.kind === "publish-drafts") {
        return publishSelected(
          eventId,
          request.shows.map(({ id }) => id),
        );
      }
      return changePerformance(request.show.id, request.kind);
    },
    retry: false,
    onSuccess: (outcome, request) => {
      const key = "action" in request ? request.action : request.kind;
      if ("problem" in outcome) {
        setNotice({ text: problemMessages[outcome.problem as PerformanceProblem], problem: true });
        void queryClient.invalidateQueries({ queryKey: staffDataKey });
        return;
      }
      if ("performance" in outcome) storePerformance(queryClient, outcome.performance);
      if ("event" in outcome) storeEvent(queryClient, outcome.event);
      if ("deleted" in outcome) {
        void queryClient.invalidateQueries({ queryKey: staffDataKey });
        setEditing(null);
      }
      setNotice({ text: done[key], problem: false });
    },
    onError: () => setNotice({ text: problemMessages.failed, problem: true }),
    onSettled: () => setConfirming(null),
  });

  if (!event) return null;

  function confirm(next: Confirmable) {
    setNotice(null);
    setDialog(next);
    setConfirming(next);
  }

  function run(action: PerformanceAction, show: OrganizerPerformance) {
    setNotice(null);
    if (action === "publish" || action === "unpublish") confirm({ kind: action, show });
    else act.mutate({ action, show });
  }

  function startAdding(from?: OrganizerPerformance) {
    const source = from ?? event?.performances.at(-1);
    setEditing(null);
    setNotice(null);
    setAdding(
      source
        ? {
            ...performanceValuesFrom(source),
            startsAt: "",
            bookingOpensAt: "",
            bookingClosesAt: "",
          }
        : newPerformance,
    );
    requestAnimationFrame(() => addHeading.current?.focus());
  }

  const drafts = event.performances.filter((show) => show.status === "draft" && !show.started);
  const empty = event.performances.length === 0;

  return (
    <div className="grid gap-6">
      <Overview event={event} />

      {drafts.length > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed bg-card/60 px-4 py-3">
          <p className="text-sm">
            <span className="font-semibold">{drafts.length} drafts</span>{" "}
            <span className="text-muted-foreground">are hidden from guests.</span>
          </p>
          <Button
            size="sm"
            disabled={act.isPending}
            onClick={() => confirm({ kind: "publish-drafts", shows: drafts })}
          >
            <SendIcon aria-hidden="true" />
            Publish all {drafts.length}
          </Button>
        </div>
      )}

      <p
        role={notice?.problem ? "alert" : "status"}
        className={cn(
          "text-sm font-medium empty:hidden",
          notice?.problem ? "text-destructive" : "text-success",
        )}
      >
        {notice?.text}
      </p>

      {!empty && (
        <ol className="grid gap-3" aria-label="Performances in start order">
          {event.performances.map((show) => (
            <PerformanceRow
              key={show.id}
              event={event}
              show={show}
              editing={editing === show.id}
              busy={act.isPending}
              onEdit={() => {
                setAdding(null);
                setNotice(null);
                setEditing(editing === show.id ? null : show.id);
              }}
              onAction={(action) => run(action, show)}
              onDuplicate={() => startAdding(show)}
              onDelete={() => confirm({ kind: "delete", show })}
            />
          ))}
        </ol>
      )}

      <AnimatePresence initial={false} mode="popLayout">
        {adding || empty ? (
          <motion.section
            key="add"
            aria-labelledby="add-performance"
            className="rounded-2xl border bg-card p-4 sm:p-6"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3, ease: easeOut }}
          >
            <div className="mb-5 grid gap-1">
              <h2
                id="add-performance"
                ref={addHeading}
                tabIndex={-1}
                className="display-title text-2xl focus:outline-none"
              >
                {empty ? "Add the first performance" : "Add a performance"}
              </h2>
              <p className="text-sm text-muted-foreground">
                {empty
                  ? "When and where the Event happens, and how many can come. It stays a draft until you publish it."
                  : "It starts as a draft with the same venue and places as the last one. Change anything you need."}
              </p>
            </div>
            <PerformanceForm
              key={JSON.stringify(adding)}
              eventId={event.id}
              performance={null}
              defaults={adding ?? newPerformance}
              onSaved={(show) => {
                storePerformance(queryClient, show);
                setAdding(null);
                setNotice({
                  text: `Added ${formatShowDate(show.startsAt, show.timeZone)} as a draft.`,
                  problem: false,
                });
              }}
              onCancel={empty ? undefined : () => setAdding(null)}
            />
          </motion.section>
        ) : (
          <motion.div key="add-button" exit={{ opacity: 0 }}>
            <Button variant="outline" onClick={() => startAdding()}>
              <CalendarPlusIcon aria-hidden="true" />
              Add performance
            </Button>
          </motion.div>
        )}
      </AnimatePresence>

      <AlertDialog
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open && !act.isPending) setConfirming(null);
        }}
      >
        <AlertDialogContent>
          {dialog && <ConfirmCopy request={dialog} event={event} />}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={act.isPending}>Cancel</AlertDialogCancel>
            <Button
              variant={dialog?.kind === "delete" ? "destructive" : "default"}
              disabled={act.isPending}
              onClick={() => confirming && act.mutate(confirming)}
            >
              {dialog && confirmLabel(dialog)}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** Totals across published Performances: what guests can see and how full it is. */
function Overview({ event }: { event: OrganizerEvent }) {
  const published = event.performances.filter((show) => show.status === "published");
  const onSale = published.filter(
    (show) => !show.started && !show.bookingsPaused && show.bookingState === "open",
  );
  const reserved = published.reduce((total, show) => total + show.reservedTicketCount, 0);
  const capacity = published.reduce((total, show) => total + show.capacity, 0);
  if (!event.performances.length) return null;
  return (
    <dl className="grid gap-px overflow-hidden rounded-2xl border bg-border sm:grid-cols-[1fr_1fr_2fr]">
      <div className="grid gap-0.5 bg-card px-4 py-3">
        <dt className="text-xs font-medium text-muted-foreground">Published</dt>
        <dd className="text-lg font-semibold tabular">
          {published.length}
          <span className="text-sm font-normal text-muted-foreground">
            {" "}
            of {event.performances.length}
          </span>
        </dd>
      </div>
      <div className="grid gap-0.5 bg-card px-4 py-3">
        <dt className="text-xs font-medium text-muted-foreground">On sale now</dt>
        <dd className="text-lg font-semibold tabular">{onSale.length}</dd>
      </div>
      <div className="grid gap-1 bg-card px-4 py-3">
        <dt className="text-xs font-medium text-muted-foreground">
          Tickets across published performances
        </dt>
        <dd>
          <HouseFill reserved={reserved} capacity={capacity} />
        </dd>
      </div>
    </dl>
  );
}

function PerformanceRow({
  event,
  show,
  editing,
  busy,
  onEdit,
  onAction,
  onDuplicate,
  onDelete,
}: {
  event: OrganizerEvent;
  show: OrganizerPerformance;
  editing: boolean;
  busy: boolean;
  onEdit: () => void;
  onAction: (action: PerformanceAction) => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const queryClient = useQueryClient();
  const panelId = useId();
  const published = show.status === "published";
  const draft = show.status === "draft";
  const primary: { action: PerformanceAction; label: string; icon: typeof SendIcon } | null =
    draft && !show.started
      ? {
          action: "publish",
          label: show.hasBeenPublished ? "Republish" : "Publish",
          icon: SendIcon,
        }
      : published && !show.started && show.bookingsPaused
        ? { action: "resume", label: "Resume bookings", icon: PlayIcon }
        : published && !show.started
          ? { action: "pause", label: "Pause bookings", icon: PauseIcon }
          : null;

  return (
    <li
      className={cn(
        "rounded-2xl border bg-card transition-shadow",
        draft && "border-dashed bg-card/60",
        editing && "shadow-sm ring-1 ring-primary/30",
      )}
    >
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-4 p-4 xl:grid-cols-[auto_minmax(0,1fr)_minmax(11rem,15rem)]">
        <DateStub startsAt={show.startsAt} timeZone={show.timeZone} draft={draft} />
        <div className="grid min-w-0 gap-1.5">
          <h3 className="flex flex-wrap items-baseline gap-x-2 text-[0.9375rem] font-semibold">
            <span className="tabular">{formatShowTime(show.startsAt, show.timeZone)}</span>
            <span className="min-w-0 truncate font-normal text-muted-foreground">{show.venue}</span>
          </h3>
          <span className="sr-only">{formatShowDate(show.startsAt, show.timeZone)}.</span>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <StatusChip show={show} />
            <p className="text-xs text-muted-foreground">{performanceExplainer(show)}</p>
          </div>
        </div>
        <HouseFill
          className="col-span-2 min-w-0 xl:col-span-1"
          reserved={show.reservedTicketCount}
          capacity={show.capacity}
          muted={draft}
        />
        <div className="col-span-2 flex flex-wrap items-center gap-2 xl:col-span-3 xl:justify-end">
          {primary && (
            <Button
              size="sm"
              variant={primary.action === "pause" ? "outline" : "default"}
              disabled={busy}
              onClick={() => onAction(primary.action)}
            >
              <primary.icon aria-hidden="true" />
              {primary.label}
            </Button>
          )}
          {published && (
            <Link
              className={buttonVariants({ variant: "outline", size: "sm" })}
              to="/staff/performances/$performanceId/bookings"
              params={{ performanceId: show.id }}
            >
              <TicketIcon aria-hidden="true" />
              Bookings
            </Link>
          )}
          <Button
            size="sm"
            variant={editing ? "secondary" : "ghost"}
            aria-expanded={editing}
            aria-controls={panelId}
            onClick={onEdit}
          >
            <PencilIcon aria-hidden="true" />
            {editing ? "Close" : "Edit"}
          </Button>
        </div>
      </div>

      <Reveal show={editing}>
        <div id={panelId} className="grid gap-6 border-t px-4 pt-5 pb-5 sm:px-6">
          <PerformanceForm
            eventId={event.id}
            performance={show}
            onSaved={(saved) => storePerformance(queryClient, saved)}
            onStale={() => void queryClient.invalidateQueries({ queryKey: staffDataKey })}
          />
          <div className="grid gap-3 border-t pt-4">
            {published && event.publicPath && (
              <ShareLink
                path={`${event.publicPath}?performance=${show.id}`}
                label="Performance link"
              />
            )}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={onDuplicate}>
                <CopyPlusIcon aria-hidden="true" />
                Add another like this
              </Button>
              {published && !show.hasBookings && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => onAction("unpublish")}
                >
                  <Undo2Icon aria-hidden="true" />
                  Unpublish
                </Button>
              )}
              {!show.hasBeenPublished && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-destructive hover:text-destructive"
                  disabled={busy}
                  onClick={onDelete}
                >
                  <Trash2Icon aria-hidden="true" />
                  Delete draft
                </Button>
              )}
            </div>
            {published && show.hasBookings && (
              <p className="text-xs text-muted-foreground">
                This performance has bookings, so it stays public. Pause bookings to stop new ones.
              </p>
            )}
          </div>
        </div>
      </Reveal>
    </li>
  );
}

function confirmLabel(request: Confirmable) {
  switch (request.kind) {
    case "publish":
      return request.show.hasBeenPublished ? "Republish" : "Publish";
    case "publish-drafts":
      return `Publish ${request.shows.length} performances`;
    case "unpublish":
      return "Unpublish";
    case "delete":
      return "Delete draft";
  }
}

function ConfirmCopy({ request, event }: { request: Confirmable; event: OrganizerEvent }) {
  const firstPublication = !event.hasBeenPublished;
  const link = `/events/${event.slug}`;
  const locking = firstPublication ? (
    <>
      {" "}
      This is the Event’s first publication, so the link <strong>{link}</strong> and the currency{" "}
      {event.currency} are fixed from now on.
    </>
  ) : null;
  switch (request.kind) {
    case "publish":
      return (
        <AlertDialogHeader>
          <AlertDialogTitle>
            Publish {formatShowDate(request.show.startsAt, request.show.timeZone)}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            Guests see it at {link} and can book it while booking is open.{locking}
          </AlertDialogDescription>
        </AlertDialogHeader>
      );
    case "publish-drafts":
      return (
        <AlertDialogHeader>
          <AlertDialogTitle>Publish {request.shows.length} performances?</AlertDialogTitle>
          <AlertDialogDescription>
            {request.shows.map((show) => formatShowDate(show.startsAt, show.timeZone)).join(", ")}{" "}
            all appear at {link} together.{locking}
          </AlertDialogDescription>
        </AlertDialogHeader>
      );
    case "unpublish":
      return (
        <AlertDialogHeader>
          <AlertDialogTitle>
            Unpublish {formatShowDate(request.show.startsAt, request.show.timeZone)}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            It returns to draft and guests no longer see it. Other performances stay public. You can
            republish it later.
          </AlertDialogDescription>
        </AlertDialogHeader>
      );
    case "delete":
      return (
        <AlertDialogHeader>
          <AlertDialogTitle>
            Delete {formatShowDate(request.show.startsAt, request.show.timeZone)}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            This draft was never published, so nobody has seen or booked it. Volunteers assigned to
            it lose that assignment.
          </AlertDialogDescription>
        </AlertDialogHeader>
      );
  }
}
