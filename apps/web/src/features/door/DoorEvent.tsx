import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect } from "react";
import type { DoorEvent } from "~/api/generated/types.gen";
import { staffDataKey } from "~/auth/staff-session";
import { doorEventsQuery } from "~/features/events/staff-events";
import { formatInEventTime } from "~/shared/event-time";
import { doorEventKey } from "./door-api";
import { setUncertainDoorWrite } from "./uncertain-write";

/** The selected door Event. `data` is `null` once the Staff Actor can no longer work it. */
export function useDoorEvent(eventId: string) {
  return useQuery({
    ...doorEventsQuery,
    select: (events) => events.find((event) => event.id === eventId) ?? null,
  });
}

/** The Event name, time and venue shown throughout door work, with a way to change it. */
export function DoorEventSummary({ event }: { event: DoorEvent }) {
  return (
    <div className="door-event">
      <p className="door-event-title">{event.title}</p>
      <p className="text-muted-foreground">
        {formatInEventTime(event.startsAt, event.timeZone)} · {event.venue}
      </p>
      <Link to="/staff" search={{}}>
        Change Event
      </Link>
    </div>
  );
}

/** Replaces door work once access ends, dropping every guest detail held for the Event. */
export function DoorAccessEnded({ eventId }: { eventId: string }) {
  const queryClient = useQueryClient();
  useEffect(() => {
    queryClient.removeQueries({ queryKey: doorEventKey(eventId) });
    // Ticket delivery holds the Booking contact's address, so it goes too.
    queryClient.removeQueries({ queryKey: [...staffDataKey, "ticket-delivery"] });
    setUncertainDoorWrite(null);
  }, [queryClient, eventId]);

  return (
    <section className="notice">
      <h1>No access to this Event</h1>
      <p>Your sign-in no longer covers this Event. Ask the Organizer if you expected access.</p>
      <p>
        <Link to="/staff" search={{}}>
          Choose an Event
        </Link>
      </p>
    </section>
  );
}
