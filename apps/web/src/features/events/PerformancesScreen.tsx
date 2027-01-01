import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations, type Translator } from "~/shared/i18n/translations";
import { Link } from "@tanstack/react-router";
import {
  CopyPlusIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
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
import { PerformanceForm } from "./PerformanceForm";
import {
  changePerformance,
  type PerformanceAction,
  type PerformanceProblem,
  publishSelected,
  removePerformance,
  storeEvent,
  storePerformance,
} from "./staff-events";

type Confirmable =
  | { kind: "publish" | "unpublish" | "delete"; show: OrganizerPerformance }
  | { kind: "publish-drafts"; shows: OrganizerPerformance[] };

/** The Event's running order: every Performance with its sales, state and next action. */
export function PerformancesScreen({ eventId }: { eventId: string }) {
  const t = useTranslations();
  const locale = useLocale();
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
        setNotice({
          text: t(`EventProblems.${outcome.problem as PerformanceProblem}`),
          problem: true,
        });
        void queryClient.invalidateQueries({ queryKey: staffDataKey });
        return;
      }
      if ("performance" in outcome) storePerformance(queryClient, outcome.performance);
      if ("event" in outcome) storeEvent(queryClient, outcome.event);
      if ("deleted" in outcome) {
        void queryClient.invalidateQueries({ queryKey: staffDataKey });
        setEditing(null);
      }
      setNotice({ text: t(`Performances.done.${key}`), problem: false });
    },
    onError: () => setNotice({ text: t("EventProblems.failed"), problem: true }),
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

  const drafts = event.performances.filter((show) => show.status === "draft");
  const empty = event.performances.length === 0;

  return (
    <div className="grid gap-6">
      {!adding && !empty && (
        <Button className="justify-self-end" variant="outline" onClick={() => startAdding()}>
          <PlusIcon aria-hidden="true" />
          {t("Performances.add")}
        </Button>
      )}
      <Overview event={event} />

      {drafts.length > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed bg-card/60 px-4 py-3">
          <p className="text-sm">
            {t.rich("Performances.hiddenDrafts", {
              count: drafts.length,
              strong: (chunks) => <span className="font-semibold">{chunks}</span>,
              muted: (chunks) => <span className="text-muted-foreground">{chunks}</span>,
            })}
          </p>
          <Button
            size="sm"
            disabled={act.isPending}
            onClick={() => confirm({ kind: "publish-drafts", shows: drafts })}
          >
            <SendIcon aria-hidden="true" />
            {t("Performances.publishAll", { count: drafts.length })}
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
        <ol className="grid gap-3" aria-label={t("Performances.inOrder")}>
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
        {(adding || empty) && (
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
                {empty ? t("Performances.addFirst") : t("Performances.addAnother")}
              </h2>
              {empty && (
                <p className="text-sm text-muted-foreground">{t("Performances.addHint")}</p>
              )}
            </div>
            <PerformanceForm
              key={JSON.stringify(adding)}
              eventId={event.id}
              freeEntry={event.freeEntry}
              performance={null}
              defaults={adding ?? newPerformance}
              onSaved={(show) => {
                storePerformance(queryClient, show);
                setAdding(null);
                setNotice({
                  text: t("Performances.added", {
                    date: formatShowDate(locale, show.startsAt, show.timeZone),
                  }),
                  problem: false,
                });
              }}
              onCancel={empty ? undefined : () => setAdding(null)}
            />
          </motion.section>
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
            <AlertDialogCancel disabled={act.isPending}>{t("Common.cancel")}</AlertDialogCancel>
            <Button
              variant={dialog?.kind === "delete" ? "destructive" : "default"}
              disabled={act.isPending}
              onClick={() => confirming && act.mutate(confirming)}
            >
              {dialog && confirmLabel(t, dialog)}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** Totals across published Performances: what guests can see and how full it is. */
function Overview({ event }: { event: OrganizerEvent }) {
  const t = useTranslations();
  const published = event.performances.filter((show) => show.status === "published");
  const onSale = published.filter(
    (show) => !show.started && !show.bookingsPaused && show.bookingState === "open",
  );
  const reserved = published.reduce((total, show) => total + show.reservedTicketCount, 0);
  const capacity = published.reduce((total, show) => total + (show.capacity ?? 0), 0);
  if (!event.performances.length) return null;
  return (
    <dl className="grid gap-px overflow-hidden rounded-2xl border bg-border sm:grid-cols-[1fr_1fr_2fr]">
      <div className="grid gap-0.5 bg-card px-4 py-3">
        <dt className="text-xs font-medium text-muted-foreground">{t("Performances.published")}</dt>
        <dd className="text-lg font-semibold tabular">
          {t.rich("Performances.publishedOf", {
            published: published.length,
            total: event.performances.length,
            muted: (chunks) => (
              <span className="text-sm font-normal text-muted-foreground">{chunks}</span>
            ),
          })}
        </dd>
      </div>
      <div className="grid gap-0.5 bg-card px-4 py-3">
        <dt className="text-xs font-medium text-muted-foreground">{t("Performances.onSaleNow")}</dt>
        <dd className="text-lg font-semibold tabular">{onSale.length}</dd>
      </div>
      <div className="grid gap-1 bg-card px-4 py-3">
        <dt className="text-xs font-medium text-muted-foreground">
          {t("Performances.ticketsPublished")}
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
  const t = useTranslations();
  const locale = useLocale();
  const queryClient = useQueryClient();
  const panelId = useId();
  const published = show.status === "published";
  const draft = show.status === "draft";
  const primary: { action: PerformanceAction; label: string; icon: typeof SendIcon } | null = draft
    ? {
        action: "publish",
        label: show.hasBeenPublished ? t("Performances.republish") : t("Performances.publish"),
        icon: SendIcon,
      }
    : published && !show.started && show.bookingsPaused
      ? { action: "resume", label: t("Performances.resume"), icon: PlayIcon }
      : published && !show.started
        ? { action: "pause", label: t("Performances.pause"), icon: PauseIcon }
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
            <span className="tabular">{formatShowTime(locale, show.startsAt, show.timeZone)}</span>
            <span className="min-w-0 truncate font-normal text-muted-foreground">{show.venue}</span>
          </h3>
          <span className="sr-only">{formatShowDate(locale, show.startsAt, show.timeZone)}.</span>
          <StatusChip show={show} />
        </div>
        {show.capacity !== null && (
          <HouseFill
            className="col-span-2 min-w-0 xl:col-span-1"
            reserved={show.reservedTicketCount}
            capacity={show.capacity}
            muted={draft}
          />
        )}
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
              {t("Performances.bookings")}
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
            {editing ? t("Common.close") : t("Common.edit")}
          </Button>
        </div>
      </div>

      <Reveal show={editing}>
        <div id={panelId} className="grid gap-6 border-t px-4 pt-5 pb-5 sm:px-6">
          <PerformanceForm
            eventId={event.id}
            freeEntry={event.freeEntry}
            performance={show}
            onSaved={(saved) => storePerformance(queryClient, saved)}
            onStale={() => void queryClient.invalidateQueries({ queryKey: staffDataKey })}
          />
          <div className="grid gap-3 border-t pt-4">
            {published && event.publicPath && (
              <ShareLink path={`${event.publicPath}?performance=${show.id}`} kind="performance" />
            )}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={onDuplicate}>
                <CopyPlusIcon aria-hidden="true" />
                {t("Performances.duplicate")}
              </Button>
              {published && !show.hasBookings && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => onAction("unpublish")}
                >
                  <Undo2Icon aria-hidden="true" />
                  {t("Performances.unpublish")}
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
                  {t("Performances.deleteDraft")}
                </Button>
              )}
            </div>
            {published && show.hasBookings && (
              <p className="text-xs text-muted-foreground">
                {t("EventProblems.PERFORMANCE_HAS_BOOKINGS")}
              </p>
            )}
          </div>
        </div>
      </Reveal>
    </li>
  );
}

function confirmLabel(t: Translator, request: Confirmable) {
  switch (request.kind) {
    case "publish":
      return request.show.hasBeenPublished
        ? t("Performances.republish")
        : t("Performances.publish");
    case "publish-drafts":
      return t("Performances.publishCount", { count: request.shows.length });
    case "unpublish":
      return t("Performances.unpublish");
    case "delete":
      return t("Performances.deleteDraft");
  }
}

function ConfirmCopy({ request, event }: { request: Confirmable; event: OrganizerEvent }) {
  const t = useTranslations();
  const locale = useLocale();
  const link = `/events/${event.slug}`;
  const date =
    "show" in request ? formatShowDate(locale, request.show.startsAt, request.show.timeZone) : "";
  const locking = event.hasBeenPublished ? null : (
    <>
      {" "}
      {t.rich(event.currency ? "Performances.locksLinkAndCurrency" : "Performances.locksLink", {
        link,
        currency: event.currency ?? "",
        strong: (chunks) => <strong>{chunks}</strong>,
      })}
    </>
  );
  switch (request.kind) {
    case "publish":
      return (
        <AlertDialogHeader>
          <AlertDialogTitle>{t("Performances.confirm.publish", { date })}</AlertDialogTitle>
          <AlertDialogDescription>
            {t(
              request.show.started
                ? "Performances.confirm.publishPastBody"
                : "Performances.confirm.publishBody",
              { link },
            )}
            {locking}
          </AlertDialogDescription>
        </AlertDialogHeader>
      );
    case "publish-drafts":
      return (
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("Performances.confirm.publishDrafts", { count: request.shows.length })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t("Performances.confirm.publishDraftsBody", {
              dates: request.shows
                .map((show) => formatShowDate(locale, show.startsAt, show.timeZone))
                .join(", "),
              link,
            })}
            {request.shows.some(({ started }) => started) && (
              <> {t("Performances.confirm.pastBookingsClosed")}</>
            )}
            {locking}
          </AlertDialogDescription>
        </AlertDialogHeader>
      );
    case "unpublish":
      return (
        <AlertDialogHeader>
          <AlertDialogTitle>{t("Performances.confirm.unpublish", { date })}</AlertDialogTitle>
          <AlertDialogDescription>{t("Performances.confirm.unpublishBody")}</AlertDialogDescription>
        </AlertDialogHeader>
      );
    case "delete":
      return (
        <AlertDialogHeader>
          <AlertDialogTitle>{t("Performances.confirm.delete", { date })}</AlertDialogTitle>
          <AlertDialogDescription>{t("Performances.confirm.deleteBody")}</AlertDialogDescription>
        </AlertDialogHeader>
      );
  }
}
