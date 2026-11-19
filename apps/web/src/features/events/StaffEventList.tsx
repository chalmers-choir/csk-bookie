import { type UseQueryResult, useQuery } from "@tanstack/react-query";
import type { OrganizerEvent } from "~/api/generated/types.gen";
import { Link } from "@tanstack/react-router";
import type { StaffSession } from "~/auth/staff-session";
import { formatInEventTime } from "~/shared/event-time";
import { Alert, AlertDescription } from "~/shared/ui/alert";
import { Button } from "~/shared/ui/button";
import { doorEventsQuery, organizerEventsQuery } from "./staff-events";

interface StaffEventRow {
  id: string;
  title: string;
  venue: string;
  startsAt: string;
  timeZone: string;
  slug?: string;
  draft?: boolean;
}

/** Lists the Events a staff role can use, with links to the actions that role is allowed. */
export function StaffEventList({ role }: { role: StaffSession["role"] }) {
  const organizer = role === "organizer";
  const organizerEvents = useQuery({
    ...organizerEventsQuery,
    enabled: organizer,
    select: (rows: OrganizerEvent[]) =>
      rows.map((event) => ({ ...event, draft: event.status === "draft" })),
  });
  const doorEvents = useQuery({ ...doorEventsQuery, enabled: !organizer });
  const events: UseQueryResult<StaffEventRow[]> = organizer ? organizerEvents : doorEvents;

  return (
    <section className="notice">
      <h1>Events</h1>
      {events.isPending && <p role="status">Loading Events…</p>}
      {events.isError && (
        <Alert className="mt-4 max-w-lg" variant="destructive">
          <AlertDescription>
            Couldn’t load Events.{" "}
            <Button variant="link" className="h-auto p-0" onClick={() => void events.refetch()}>
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {events.data?.length === 0 && (
        <p>
          {organizer
            ? "No Events yet."
            : "No Events are open for door work. Ask your Organizer if you expected one."}
        </p>
      )}
      {events.data && events.data.length > 0 && (
        <ul className="staff-events">
          {events.data.map((event) => {
            const eventId = event.id;
            return (
              <li key={eventId}>
                <h2>{event.title}</h2>
                <p>
                  {formatInEventTime(event.startsAt, event.timeZone)} · {event.venue}
                </p>
                {event.slug && (
                  <p className="text-muted-foreground">
                    {event.draft ? "Draft" : "Published"} · /events/{event.slug}
                  </p>
                )}
                <nav aria-label={`Actions for ${event.title}`}>
                  {!event.draft && (
                    <>
                      <Link to="/staff/events/$eventId/bookings" params={{ eventId }}>
                        Bookings
                      </Link>
                      <Link to="/staff/events/$eventId/check-in" params={{ eventId }}>
                        Check-in
                      </Link>
                    </>
                  )}
                  {organizer && (
                    <Link to="/staff/events/$eventId/volunteers" params={{ eventId }}>
                      Volunteer access
                    </Link>
                  )}
                </nav>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
