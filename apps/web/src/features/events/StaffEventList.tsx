import { type UseQueryResult, useQuery } from "@tanstack/react-query";
import type { OrganizerEvent } from "~/api/generated/types.gen";
import { Link } from "@tanstack/react-router";
import type { StaffSession } from "~/auth/staff-session";
import { CalendarPlusIcon, PlusIcon, SettingsIcon, TicketIcon, UsersIcon } from "lucide-react";
import { eventDayParts, formatInEventTime } from "~/shared/event-time";
import { LoadingRows, PageHeader } from "~/shared/page";
import { Alert, AlertDescription } from "~/shared/ui/alert";
import { Badge } from "~/shared/ui/badge";
import { Button, buttonVariants } from "~/shared/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "~/shared/ui/empty";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "~/shared/ui/item";
import { bookingStateLabel, publicationLabel } from "./event-status";
import { doorEventsQuery, organizerEventsQuery } from "./staff-events";

interface StaffEventRow {
  id: string;
  title: string;
  venue: string;
  startsAt: string;
  timeZone: string;
  slug?: string;
  draft?: boolean;
  concertId?: string;
  concertSlug?: string;
  /** Publication and booking states, shown to Organizers. */
  status?: [publication: string, booking: string];
}

/** Lists the Events a staff role can use, with links to the actions that role is allowed. */
export function StaffEventList({ role }: { role: StaffSession["role"] }) {
  const organizer = role === "organizer";
  const organizerEvents = useQuery({
    ...organizerEventsQuery,
    enabled: organizer,
    select: (rows: OrganizerEvent[]) =>
      rows.map((event) => ({
        ...event,
        draft: event.status === "draft",
        status: [publicationLabel(event), bookingStateLabel(event)] as [string, string],
      })),
  });
  const doorEvents = useQuery({ ...doorEventsQuery, enabled: !organizer });
  const events: UseQueryResult<StaffEventRow[]> = organizer ? organizerEvents : doorEvents;

  const groups = new Map<string, StaffEventRow[]>();
  for (const row of events.data ?? []) {
    const key = row.concertId ?? row.id;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return (
    <section>
      <PageHeader
        title="Events"
        meta={
          organizer ? "Create, publish and run your Events." : "Events you can work at the door."
        }
        actions={
          organizer && (
            <Link className={buttonVariants()} to="/staff/events/new">
              <PlusIcon aria-hidden="true" />
              New Event
            </Link>
          )
        }
      />
      {events.isPending && <LoadingRows label="Loading Events…" rows={3} />}
      {events.isError && (
        <Alert className="max-w-lg" variant="destructive">
          <AlertDescription>
            Couldn’t load Events.{" "}
            <Button variant="link" className="h-auto p-0" onClick={() => void events.refetch()}>
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {events.data?.length === 0 && (
        <Empty className="border border-dashed bg-card/60">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CalendarPlusIcon />
            </EmptyMedia>
            <EmptyTitle>{organizer ? "No Events yet." : "No Events open for door work"}</EmptyTitle>
            {!organizer && (
              <EmptyDescription>
                No Events are open for door work. Ask your Organizer if you expected one.
              </EmptyDescription>
            )}
          </EmptyHeader>
        </Empty>
      )}
      {events.data && events.data.length > 0 && (
        <ItemGroup className="gap-2">
          {Array.from(groups.values(), (performances) => {
            const [event] = performances;
            if (!event) return null;
            if (performances.length > 1) {
              return (
                <Item
                  key={event.concertId}
                  role="listitem"
                  variant="outline"
                  className="grid bg-card"
                >
                  <h2 className="font-semibold">
                    <Link
                      to="/staff/events/$eventId"
                      params={{ eventId: event.id }}
                      className="underline"
                    >
                      {event.title || "Untitled Event"}
                    </Link>
                  </h2>
                  <ul className="grid w-full gap-2 text-sm">
                    {performances.map((show) => (
                      <li key={show.id} className="flex flex-wrap justify-between gap-2">
                        <Link
                          to="/staff/events/$eventId"
                          params={{ eventId: show.id }}
                          className="underline"
                        >
                          {formatInEventTime(show.startsAt, show.timeZone)} · {show.venue}
                        </Link>
                        <span>{show.status?.join(" · ")}</span>
                      </li>
                    ))}
                  </ul>
                </Item>
              );
            }
            const eventId = event.id;
            const title = event.title || "Untitled Event";
            const { day, month } = eventDayParts(event.startsAt, event.timeZone);
            return (
              <Item
                key={eventId}
                role="listitem"
                variant="outline"
                className="bg-card px-3 py-3 sm:px-4"
              >
                <ItemMedia
                  aria-hidden="true"
                  className="h-12 w-11 flex-col gap-0 rounded-lg bg-accent text-accent-foreground"
                >
                  <span className="text-[0.7rem] leading-none font-semibold">{month}</span>
                  <span className="font-display text-xl leading-none font-medium tabular">
                    {day}
                  </span>
                </ItemMedia>
                <ItemContent className="min-w-0 gap-1">
                  <ItemTitle className="line-clamp-none">
                    <h2 className="text-[0.9375rem] font-semibold">{title}</h2>
                  </ItemTitle>
                  <ItemDescription className="line-clamp-none">
                    {formatInEventTime(event.startsAt, event.timeZone)} · {event.venue}
                  </ItemDescription>
                  {event.slug && (
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      {event.status && (
                        <>
                          <Badge variant={event.draft ? "outline" : "default"}>
                            {event.status[0]}
                          </Badge>
                          <span className="sr-only"> · </span>
                          <Badge variant="secondary">{event.status[1]}</Badge>
                          <span className="sr-only"> · </span>
                        </>
                      )}
                      <span className="truncate">/events/{event.slug}</span>
                    </div>
                  )}
                </ItemContent>
                <ItemActions className="basis-full flex-wrap gap-1.5 pl-14 sm:basis-auto sm:pl-0">
                  <nav
                    aria-label={`Actions for ${title}`}
                    className="flex flex-wrap gap-1.5 sm:justify-end"
                  >
                    {!event.draft && (
                      <Link
                        className={buttonVariants({
                          variant: organizer ? "outline" : "default",
                          size: "sm",
                        })}
                        to="/staff/events/$eventId/bookings"
                        params={{ eventId }}
                      >
                        <TicketIcon aria-hidden="true" className="max-sm:hidden" />
                        Bookings
                      </Link>
                    )}
                    {organizer && (
                      <Link
                        className={buttonVariants({ variant: "outline", size: "sm" })}
                        to="/staff/events/$eventId/volunteers"
                        params={{ eventId }}
                      >
                        <UsersIcon aria-hidden="true" className="max-sm:hidden" />
                        Volunteer access
                      </Link>
                    )}
                    {organizer && (
                      <Link
                        className={buttonVariants({ variant: "default", size: "sm" })}
                        to="/staff/events/$eventId"
                        params={{ eventId }}
                      >
                        <SettingsIcon aria-hidden="true" className="max-sm:hidden" />
                        Manage
                      </Link>
                    )}
                  </nav>
                </ItemActions>
              </Item>
            );
          })}
        </ItemGroup>
      )}
    </section>
  );
}
