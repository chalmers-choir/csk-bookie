import { StaffPayments } from "~/features/bookings/StaffPayments";
import { useLocale, useTranslations } from "~/shared/i18n/translations";
import { intlLocale, type Locale } from "~/shared/locale";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CalendarPlusIcon, ChevronRightIcon, MapPinIcon, PlusIcon, TicketIcon } from "lucide-react";
import type { DoorPerformance, OrganizerEvent } from "~/api/generated/types.gen";
import type { StaffSession } from "~/auth/staff-session";
import { LoadingRows, PageHeader } from "~/shared/page";
import { Alert, AlertDescription } from "~/shared/ui/alert";
import { Badge } from "~/shared/ui/badge";
import { Button, buttonVariants } from "~/shared/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "~/shared/ui/empty";
import { DateStub, formatShowTime, HouseFill } from "./admin-ui";
import { doorEventsQuery, organizerEventsQuery } from "./staff-events";

/** The staff home: Events for Organizers, and the Performances Door Staff can work. */
export function StaffEventList({ role }: { role: StaffSession["role"] }) {
  return role === "organizer" ? <OrganizerEvents /> : <DoorPerformances />;
}

function LoadProblem({ retry }: { retry: () => void }) {
  const t = useTranslations();
  return (
    <Alert className="max-w-lg" variant="destructive">
      <AlertDescription>
        {t("Events.listFailed")}{" "}
        <Button variant="link" className="h-auto p-0" onClick={retry}>
          {t("Common.tryAgain")}
        </Button>
      </AlertDescription>
    </Alert>
  );
}

function OrganizerEvents() {
  const t = useTranslations();
  const events = useQuery(organizerEventsQuery);
  return (
    <section>
      <PageHeader
        title={t("Events.title")}
        actions={
          <>
            <Link className={buttonVariants({ variant: "outline" })} to="/staff/venues">
              <MapPinIcon aria-hidden="true" />
              {t("Venues.title")}
            </Link>
            <Link className={buttonVariants()} to="/staff/events/new">
              <PlusIcon aria-hidden="true" />
              {t("Events.new")}
            </Link>
          </>
        }
      />
      <StaffPayments />
      {events.isPending && <LoadingRows label={t("Events.loading")} rows={3} />}
      {events.isError && <LoadProblem retry={() => void events.refetch()} />}
      {events.data?.length === 0 && (
        <Empty className="border border-dashed bg-card/60">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CalendarPlusIcon />
            </EmptyMedia>
            <EmptyTitle>{t("Events.none")}</EmptyTitle>
            <EmptyDescription>{t("Events.noneBody")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      {events.data && events.data.length > 0 && (
        <ul className="grid gap-3">
          {events.data.map((event) => (
            <EventRow key={event.id} event={event} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** A short performance tag such as `12 Nov 18.00`. */
function performanceTag(locale: Locale, show: OrganizerEvent["performances"][number]) {
  const parts = new Intl.DateTimeFormat(intlLocale[locale], {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: show.timeZone,
  })
    .formatToParts(new Date(show.startsAt))
    .reduce<Record<string, string>>((all, part) => ({ ...all, [part.type]: part.value }), {});
  return `${parts.day} ${parts.month} ${parts.hour}.${parts.minute}`;
}

function EventRow({ event }: { event: OrganizerEvent }) {
  const t = useTranslations();
  const locale = useLocale();
  const shows = event.performances;
  const published = shows.filter((show) => show.status === "published");
  const drafts = shows.length - published.length;
  const reserved = published.reduce((total, show) => total + show.reservedTicketCount, 0);
  const capacity = published.reduce((total, show) => total + (show.capacity ?? 0), 0);
  const title = event.title || t("Common.untitledEvent");

  return (
    <li>
      <Link
        to="/staff/events/$eventId"
        params={{ eventId: event.id }}
        className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 rounded-2xl border bg-card p-4 text-foreground no-underline transition-colors hover:border-primary/40"
      >
        <div className="grid min-w-0 gap-1">
          <h2 className="display-title truncate text-2xl group-hover:text-primary">{title}</h2>
          <div className="flex flex-wrap gap-1.5">
            {[...shows]
              .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
              .map((show) => (
                <Badge key={show.id} variant="outline">
                  {performanceTag(locale, show)}
                </Badge>
              ))}
          </div>
          {event.freeEntry ? (
            <p className="text-sm text-muted-foreground">{t("PerformanceState.freeEntry")}</p>
          ) : (
            <HouseFill reserved={reserved} capacity={capacity} muted={published.length === 0} />
          )}
          {shows.length === 0 && (
            <p className="text-sm text-muted-foreground">{t("Events.noPerformances")}</p>
          )}
          <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {!event.publicPath && <span>{t("Events.notPublic")}</span>}
            {drafts > 0 && <span>{t("Events.drafts", { count: drafts })}</span>}
          </p>
        </div>
        <ChevronRightIcon
          aria-hidden="true"
          className="size-5 text-muted-foreground group-hover:text-primary"
        />
      </Link>
    </li>
  );
}

function DoorPerformances() {
  const t = useTranslations();
  const performances = useQuery(doorEventsQuery);
  return (
    <section>
      <PageHeader title={t("Door.title")} meta={t("Door.choose")} />
      {performances.isPending && <LoadingRows label={t("Door.loadingPerformances")} rows={3} />}
      {performances.isError && <LoadProblem retry={() => void performances.refetch()} />}
      {performances.data?.length === 0 && (
        <Empty className="border border-dashed bg-card/60">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <TicketIcon />
            </EmptyMedia>
            <EmptyTitle>{t("Door.none")}</EmptyTitle>
            <EmptyDescription>{t("Door.noneBody")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      {performances.data && performances.data.length > 0 && (
        <ul className="grid gap-2">
          {performances.data.map((show) => (
            <DoorRow key={show.id} show={show} />
          ))}
        </ul>
      )}
    </section>
  );
}

function DoorRow({ show }: { show: DoorPerformance }) {
  const t = useTranslations();
  const locale = useLocale();
  return (
    <li>
      <Link
        to="/staff/performances/$performanceId/bookings"
        params={{ performanceId: show.id }}
        className="group flex items-center gap-4 rounded-2xl border bg-card p-3 text-foreground no-underline transition-colors hover:border-primary/40"
      >
        <DateStub startsAt={show.startsAt} timeZone={show.timeZone} />
        <div className="grid min-w-0 flex-1 gap-0.5">
          <h2 className="truncate font-semibold group-hover:text-primary">{show.title}</h2>
          <p className="truncate text-sm text-muted-foreground">
            {formatShowTime(locale, show.startsAt, show.timeZone)}, {show.venue}
          </p>
        </div>
        <span className="hidden text-sm font-medium text-primary sm:inline">{t("Door.open")}</span>
        <ChevronRightIcon aria-hidden="true" className="size-5 text-muted-foreground" />
      </Link>
    </li>
  );
}
