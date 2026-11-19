import { queryOptions } from "@tanstack/react-query";
import { client } from "~/api/client";
import { getOrganizerEvent, listDoorEvents, listOrganizerEvents } from "~/api/generated/sdk.gen";
import { staffDataKey } from "~/auth/staff-session";

/** Published Events the signed-in staff member can work the door for. */
export const doorEventsQuery = queryOptions({
  queryKey: [...staffDataKey, "door-events"],
  retry: false,
  queryFn: async ({ signal }) => {
    const result = await listDoorEvents({ client, signal });
    if (!result.data) throw new Error("Could not load door Events");
    return result.data;
  },
});

/** Every Event, including drafts. Organizer only. */
export const organizerEventsQuery = queryOptions({
  queryKey: [...staffDataKey, "organizer-events"],
  retry: false,
  queryFn: async ({ signal }) => {
    const result = await listOrganizerEvents({ client, signal });
    if (!result.data) throw new Error("Could not load Events");
    return result.data;
  },
});

export function organizerEventQuery(eventId: string) {
  return queryOptions({
    queryKey: [...staffDataKey, "organizer-events", eventId],
    retry: false,
    queryFn: async ({ signal }) => {
      const result = await getOrganizerEvent({ client, signal, path: { eventId } });
      if (result.error?.code === "EVENT_NOT_FOUND") return null;
      if (!result.data) throw new Error("Could not load the Event");
      return result.data;
    },
  });
}
