import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "~/shared/i18n/translations";
import { Link } from "@tanstack/react-router";
import { useEffect } from "react";
import type { DoorPerformance as DoorEvent } from "~/api/generated/types.gen";
import { staffDataKey } from "~/auth/staff-session";
import { doorEventsQuery } from "~/features/events/staff-events";
import { formatInEventTime } from "~/shared/event-time";
import { ScreenMessage } from "~/shared/page";
import { buttonVariants } from "~/shared/ui/button";
import { DoorClosedIcon } from "lucide-react";
import { doorEventKey } from "./door-api";
import { setUncertainDoorWrite } from "./uncertain-write";

/** The selected door Event. `data` is `null` once the Staff Actor can no longer work it. */
export function useDoorEvent(eventId: string) {
  return useQuery({
    ...doorEventsQuery,
    select: (events) => events.find((event) => event.id === eventId) ?? null,
  });
}

/** The Event name, time and venue shown throughout door work. */
export function DoorEventSummary({ event }: { event: DoorEvent }) {
  const locale = useLocale();
  return (
    <div className="grid gap-0.5">
      <p className="text-sm font-semibold">{event.title}</p>
      <p className="text-xs text-muted-foreground">
        {formatInEventTime(locale, event.startsAt, event.timeZone)} · {event.venue}
      </p>
    </div>
  );
}

/** Replaces door work once access ends, dropping every guest detail held for the Event. */
export function DoorAccessEnded({ eventId }: { eventId: string }) {
  const t = useTranslations();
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
      title={t("App.accessDenied.event.title")}
      actions={
        <Link className={buttonVariants({ variant: "outline" })} to="/staff" search={{}}>
          {t("Door.choosePerformance")}
        </Link>
      }
    >
      {t("Door.accessEnded")}
    </ScreenMessage>
  );
}
