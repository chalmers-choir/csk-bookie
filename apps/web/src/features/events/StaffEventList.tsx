import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CalendarPlusIcon, ChevronRightIcon, PlusIcon, TicketIcon } from "lucide-react";
import type { DoorPerformance, OrganizerEvent } from "~/api/generated/types.gen";
import type { StaffSession } from "~/auth/staff-session";
import { LoadingRows, PageHeader } from "~/shared/page";
import { Alert, AlertDescription } from "~/shared/ui/alert";
import { Button, buttonVariants } from "~/shared/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "~/shared/ui/empty";
import { DateStub, formatShowDate, formatShowTime, HouseFill } from "./admin-ui";
import { doorEventsQuery, organizerEventsQuery } from "./staff-events";

/** The staff home: Events for Organizers, and the Performances Door Staff can work. */
export function StaffEventList({ role }: { role: StaffSession["role"] }) {
  return role === "organizer" ? <OrganizerEvents /> : <DoorPerformances />;
}

function LoadProblem({ retry }: { retry: () => void }) {
  return (
    <Alert className="max-w-lg" variant="destructive">
      <AlertDescription>
        Couldn’t load the list.{" "}
        <Button variant="link" className="h-auto p-0" onClick={retry}>
          Try again
        </Button>
      </AlertDescription>
    </Alert>
  );
}

function OrganizerEvents() {
  const events = useQuery(organizerEventsQuery);
  return (
    <section>
      <PageHeader
        title="Events"
        meta="Each Event has one link and one set of prices, with as many performances as you need."
        actions={
          <Link className={buttonVariants()} to="/staff/events/new">
            <PlusIcon aria-hidden="true" />
            New Event
          </Link>
        }
      />
      {events.isPending && <LoadingRows label="Loading Events…" rows={3} />}
      {events.isError && <LoadProblem retry={() => void events.refetch()} />}
      {events.data?.length === 0 && (
        <Empty className="border border-dashed bg-card/60">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CalendarPlusIcon />
            </EmptyMedia>
            <EmptyTitle>No Events yet</EmptyTitle>
            <EmptyDescription>
              Create an Event, then add its performances. Nothing is public until you publish.
            </EmptyDescription>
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

function EventRow({ event }: { event: OrganizerEvent }) {
  const shows = event.performances;
  const upcoming = shows.filter((show) => !show.started);
  const next = upcoming[0] ?? shows.at(-1);
  const published = shows.filter((show) => show.status === "published");
  const drafts = shows.length - published.length;
  const reserved = published.reduce((total, show) => total + show.reservedTicketCount, 0);
  const capacity = published.reduce((total, show) => total + show.capacity, 0);
  const title = event.title || "Untitled Event";

  return (
    <li>
      <Link
        to="/staff/events/$eventId"
        params={{ eventId: event.id }}
        className="group grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 rounded-2xl border bg-card p-4 text-foreground no-underline transition-colors hover:border-primary/40 md:grid-cols-[auto_minmax(0,1fr)_14rem_auto]"
      >
        {next ? (
          <DateStub
            startsAt={next.startsAt}
            timeZone={next.timeZone}
            draft={next.status === "draft"}
          />
        ) : (
          <div
            aria-hidden="true"
            className="grid h-[4.25rem] w-16 place-items-center rounded-xl border border-dashed text-muted-foreground"
          >
            <CalendarPlusIcon className="size-5" />
          </div>
        )}
        <div className="grid min-w-0 gap-1">
          <h2 className="display-title truncate text-2xl group-hover:text-primary">{title}</h2>
          <p className="text-sm text-muted-foreground">
            {shows.length === 0
              ? "No performances yet. Add the first one."
              : upcoming.length === 0
                ? `Last performance ${formatShowDate(shows.at(-1)!.startsAt, shows.at(-1)!.timeZone)}`
                : `${upcoming.length === 1 ? "Next" : `${upcoming.length} upcoming, next`} ${formatShowDate(upcoming[0]!.startsAt, upcoming[0]!.timeZone)}`}
          </p>
          <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {event.publicPath ? <span>{event.publicPath}</span> : <span>Not public yet</span>}
            {drafts > 0 && <span>{drafts === 1 ? "1 draft" : `${drafts} drafts`}</span>}
          </p>
        </div>
        <HouseFill
          className="col-span-3 md:col-span-1"
          reserved={reserved}
          capacity={capacity}
          muted={published.length === 0}
        />
        <ChevronRightIcon
          aria-hidden="true"
          className="col-start-3 row-start-1 size-5 text-muted-foreground group-hover:text-primary md:col-start-4"
        />
      </Link>
    </li>
  );
}

function DoorPerformances() {
  const performances = useQuery(doorEventsQuery);
  return (
    <section>
      <PageHeader title="Door" meta="Choose the performance you’re working." />
      {performances.isPending && <LoadingRows label="Loading performances…" rows={3} />}
      {performances.isError && <LoadProblem retry={() => void performances.refetch()} />}
      {performances.data?.length === 0 && (
        <Empty className="border border-dashed bg-card/60">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <TicketIcon />
            </EmptyMedia>
            <EmptyTitle>No performances to work</EmptyTitle>
            <EmptyDescription>
              Your sign-in doesn’t cover a published performance right now. Ask the Organizer if you
              expected one.
            </EmptyDescription>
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
            {formatShowTime(show.startsAt, show.timeZone)}, {show.venue}
          </p>
        </div>
        <span className="hidden text-sm font-medium text-primary sm:inline">Open door list</span>
        <ChevronRightIcon aria-hidden="true" className="size-5 text-muted-foreground" />
      </Link>
    </li>
  );
}
