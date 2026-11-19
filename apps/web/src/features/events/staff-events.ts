import { queryOptions } from "@tanstack/react-query";
import { client } from "~/api/client";
import {
  createOrganizerEvent,
  getOrganizerEvent,
  listDoorEvents,
  listOrganizerEvents,
  pauseOrganizerEventBookings,
  previewOrganizerEvent,
  publishOrganizerEvent,
  resumeOrganizerEventBookings,
  unpublishOrganizerEvent,
  updateOrganizerEvent,
} from "~/api/generated/sdk.gen";
import type {
  CreateOrganizerEventData,
  OrganizerEvent,
  OrganizerEventConflict,
  UpdateOrganizerEventData,
} from "~/api/generated/types.gen";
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

export function organizerEventPreviewQuery(eventId: string) {
  return queryOptions({
    queryKey: [...staffDataKey, "organizer-events", eventId, "preview"],
    retry: false,
    queryFn: async ({ signal }) => {
      const result = await previewOrganizerEvent({ client, signal, path: { eventId } });
      if (result.error?.code === "EVENT_NOT_FOUND") return null;
      if (!result.data) throw new Error("Could not load the preview");
      return result.data;
    },
  });
}

type EventConflictCode = OrganizerEventConflict["code"];

/** A server answer the Organizer can act on. Anything else is reported as a failed request. */
export type EventChangeOutcome =
  | { event: OrganizerEvent }
  | { problem: EventConflictCode | "EVENT_NOT_FOUND" | "INVALID_REQUEST" };

type EventChangeResult = {
  data?: OrganizerEvent;
  error?: { code: string };
};

function eventChangeOutcome(result: EventChangeResult, failure: string): EventChangeOutcome {
  if (result.data) return { event: result.data };
  const code = result.error?.code;
  if (code === "EVENT_NOT_FOUND" || code === "INVALID_REQUEST" || isConflictCode(code)) {
    return { problem: code };
  }
  throw new Error(failure);
}

// A Record makes the type checker flag a contract code this list misses.
const conflictCodes: Record<EventConflictCode, true> = {
  EVENT_SLUG_IN_USE: true,
  EVENT_COPY_REQUIRED: true,
  EVENT_NOT_PUBLISHED: true,
  EVENT_HAS_BOOKINGS: true,
  EVENT_SLUG_OR_CURRENCY_LOCKED: true,
  EVENT_PERFORMANCE_LOCKED: true,
  EVENT_ALREADY_STARTED: true,
  EVENT_CAPACITY_BELOW_RESERVED: true,
};

function isConflictCode(code: string | undefined): code is EventConflictCode {
  return code !== undefined && Object.hasOwn(conflictCodes, code);
}

export async function createEventDraft(body: CreateOrganizerEventData["body"]) {
  return eventChangeOutcome(
    await createOrganizerEvent({ client, body }),
    "Could not create the Event",
  );
}

export async function saveEventDraft(eventId: string, body: UpdateOrganizerEventData["body"]) {
  return eventChangeOutcome(
    await updateOrganizerEvent({ client, path: { eventId }, body }),
    "Could not save the Event",
  );
}

export type EventAction = "publish" | "unpublish" | "pause" | "resume";

const eventActions = {
  publish: publishOrganizerEvent,
  unpublish: unpublishOrganizerEvent,
  pause: pauseOrganizerEventBookings,
  resume: resumeOrganizerEventBookings,
};

export async function changeEventState(eventId: string, action: EventAction) {
  return eventChangeOutcome(
    await eventActions[action]({ client, path: { eventId } }),
    "Could not update the Event",
  );
}
