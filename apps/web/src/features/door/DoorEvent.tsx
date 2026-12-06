import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect } from "react";
import type { DoorPerformance as DoorEvent } from "~/api/generated/types.gen";
import { staffDataKey } from "~/auth/staff-session";
import { doorEventsQuery } from "~/features/events/staff-events";
import { formatInEventTime } from "~/shared/event-time";
import { ScreenMessage } from "~/shared/page";
import { buttonVariants } from "~/shared/ui/button";
import { ArrowLeftRightIcon, DoorClosedIcon } from "lucide-react";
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
    <div className="mt-4 flex items-center gap-3 rounded-xl border bg-card py-2 pr-2 pl-3.5 sm:mt-6">
      <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-success" />
      <div className="grid min-w-0 flex-1 leading-tight">
        <p className="truncate text-sm font-semibold">{event.title}</p>
        <p className="truncate text-xs text-muted-foreground">
          {formatInEventTime(event.startsAt, event.timeZone)} · {event.venue}
        </p>
      </div>
      <Link className={buttonVariants({ variant: "ghost", size: "sm" })} to="/staff" search={{}}>
        <ArrowLeftRightIcon aria-hidden="true" />
        Change performance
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
    <ScreenMessage
      icon={<DoorClosedIcon />}
      title="No access to this performance"
      actions={
        <Link className={buttonVariants({ variant: "outline" })} to="/staff" search={{}}>
          Choose a performance
        </Link>
      }
    >
      Your sign-in no longer covers this performance. Ask the Organizer if you expected access.
    </ScreenMessage>
  );
}
