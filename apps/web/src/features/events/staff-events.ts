import { type QueryClient, queryOptions } from "@tanstack/react-query";
import { client } from "~/api/client";
import {
  createOrganizerEvent,
  createPerformance,
  deletePerformance,
  describeEventImage,
  getOrganizerEvent,
  listDoorPerformances,
  listOrganizerEvents,
  pausePerformanceBookings,
  previewOrganizerEvent,
  publishPerformance,
  publishPerformances,
  removeEventImage,
  removeEventPoster,
  resumePerformanceBookings,
  unpublishPerformance,
  updateOrganizerEvent,
  updatePerformance,
  uploadEventImage,
  uploadEventPoster,
} from "~/api/generated/sdk.gen";
import type {
  EventImageDescription,
  OrganizerEvent,
  OrganizerEventConflict,
  OrganizerEventInput,
  OrganizerEventPatch,
  OrganizerPerformance,
  OrganizerPerformanceConflict,
  PerformanceInput,
  PerformancePatch,
} from "~/api/generated/types.gen";
import { staffDataKey } from "~/auth/staff-session";

/** Published Performances the signed-in staff member can work the door for. */
export const doorEventsQuery = queryOptions({
  queryKey: [...staffDataKey, "door-performances"],
  retry: false,
  queryFn: async ({ signal }) => {
    const result = await listDoorPerformances({ client, signal });
    if (!result.data) throw new Error("Could not load door Performances");
    return result.data;
  },
});

const organizerEventsKey = [...staffDataKey, "organizer-events"] as const;

/** Every Event with its Performances, including drafts. Organizer only. */
export const organizerEventsQuery = queryOptions({
  queryKey: organizerEventsKey,
  retry: false,
  queryFn: async ({ signal }) => {
    const result = await listOrganizerEvents({ client, signal });
    if (!result.data) throw new Error("Could not load Events");
    return result.data;
  },
});

export function organizerEventQuery(eventId: string) {
  return queryOptions({
    queryKey: [...organizerEventsKey, eventId],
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
    queryKey: [...organizerEventsKey, eventId, "preview"],
    retry: false,
    queryFn: async ({ signal }) => {
      const result = await previewOrganizerEvent({ client, signal, path: { eventId } });
      if (result.error?.code === "EVENT_NOT_FOUND") return null;
      if (!result.data) throw new Error("Could not load the preview");
      return result.data;
    },
  });
}

/** Puts a server answer into the cache and refreshes everything derived from it. */
export function storeEvent(queryClient: QueryClient, event: OrganizerEvent) {
  queryClient.setQueryData(organizerEventQuery(event.id).queryKey, event);
  void queryClient.invalidateQueries({ queryKey: organizerEventsKey });
}

/** Replaces one Performance in its cached Event, then refreshes the Event from the server. */
export function storePerformance(queryClient: QueryClient, performance: OrganizerPerformance) {
  const key = organizerEventQuery(performance.eventId).queryKey;
  queryClient.setQueryData(key, (event) => {
    if (!event) return event;
    const others = event.performances.filter(({ id }) => id !== performance.id);
    const performances = [...others, performance].sort((a, b) =>
      a.startsAt.localeCompare(b.startsAt),
    );
    return { ...event, performances };
  });
  void queryClient.invalidateQueries({ queryKey: organizerEventsKey });
}

export type EventProblem = OrganizerEventConflict["code"] | "EVENT_NOT_FOUND" | "INVALID_REQUEST";
export type PerformanceProblem =
  | OrganizerPerformanceConflict["code"]
  | "EVENT_NOT_FOUND"
  | "PERFORMANCE_NOT_FOUND"
  | "INVALID_REQUEST";

/** A server answer the Organizer can act on. Anything else is reported as a failed request. */
export type EventOutcome = { event: OrganizerEvent } | { problem: EventProblem };
export type PerformanceOutcome =
  | { performance: OrganizerPerformance }
  | { problem: PerformanceProblem };

// Records make the type checker flag a contract code these lists miss.
const eventProblems: Record<EventProblem, true> = {
  EVENT_SLUG_IN_USE: true,
  EVENT_COPY_REQUIRED: true,
  EVENT_LOCATION_REQUIRED: true,
  EVENT_SLUG_OR_CURRENCY_LOCKED: true,
  EVENT_HAS_BOOKINGS: true,
  EVENT_NOT_FOUND: true,
  INVALID_REQUEST: true,
};

const performanceProblems: Record<PerformanceProblem, true> = {
  EVENT_COPY_REQUIRED: true,
  EVENT_LOCATION_REQUIRED: true,
  EVENT_IMAGE_ALT_REQUIRED: true,
  EVENT_NOT_FOUND: true,
  PERFORMANCE_NOT_FOUND: true,
  PERFORMANCE_NOT_PUBLISHED: true,
  PERFORMANCE_HAS_BOOKINGS: true,
  PERFORMANCE_PUBLISHED: true,
  PERFORMANCE_LOCKED: true,
  FREE_ENTRY_EVENT: true,
  PERFORMANCE_ALREADY_STARTED: true,
  PERFORMANCE_CAPACITY_BELOW_RESERVED: true,
  INVALID_REQUEST: true,
};

function problemFrom<Code extends string>(
  known: Record<Code, true>,
  error: { code?: string } | undefined,
  failure: string,
): Code {
  const code = error?.code;
  if (code !== undefined && Object.hasOwn(known, code)) return code as Code;
  throw new Error(failure);
}

export async function createEvent(body: OrganizerEventInput): Promise<EventOutcome> {
  const result = await createOrganizerEvent({ client, body });
  if (result.data) return { event: result.data };
  return { problem: problemFrom(eventProblems, result.error, "Could not create the Event") };
}

export async function saveEvent(eventId: string, body: OrganizerEventPatch): Promise<EventOutcome> {
  const result = await updateOrganizerEvent({ client, path: { eventId }, body });
  if (result.data) return { event: result.data };
  return { problem: problemFrom(eventProblems, result.error, "Could not save the Event") };
}

export async function addPerformance(
  eventId: string,
  body: PerformanceInput,
): Promise<PerformanceOutcome> {
  const result = await createPerformance({ client, path: { eventId }, body });
  if (result.data) return { performance: result.data };
  return {
    problem: problemFrom(performanceProblems, result.error, "Could not add the Performance"),
  };
}

export async function savePerformance(
  performanceId: string,
  body: PerformancePatch,
): Promise<PerformanceOutcome> {
  const result = await updatePerformance({ client, path: { performanceId }, body });
  if (result.data) return { performance: result.data };
  return {
    problem: problemFrom(performanceProblems, result.error, "Could not save the Performance"),
  };
}

export async function removePerformance(
  performanceId: string,
): Promise<{ deleted: true } | { problem: PerformanceProblem }> {
  const result = await deletePerformance({ client, path: { performanceId } });
  if (result.response?.status === 204) return { deleted: true };
  return {
    problem: problemFrom(performanceProblems, result.error, "Could not delete the Performance"),
  };
}

export type PerformanceAction = "publish" | "unpublish" | "pause" | "resume";

const performanceActions = {
  publish: publishPerformance,
  unpublish: unpublishPerformance,
  pause: pausePerformanceBookings,
  resume: resumePerformanceBookings,
};

export async function changePerformance(
  performanceId: string,
  action: PerformanceAction,
): Promise<PerformanceOutcome> {
  const result = await performanceActions[action]({ client, path: { performanceId } });
  if (result.data) return { performance: result.data };
  return {
    problem: problemFrom(performanceProblems, result.error, "Could not update the Performance"),
  };
}

export async function publishSelected(
  eventId: string,
  performanceIds: string[],
): Promise<{ event: OrganizerEvent } | { problem: PerformanceProblem }> {
  const result = await publishPerformances({ client, path: { eventId }, body: { performanceIds } });
  if (result.data) return { event: result.data };
  return {
    problem: problemFrom(performanceProblems, result.error, "Could not publish the Performances"),
  };
}

export type ImageProblem =
  | "EVENT_IMAGE_ALT_REQUIRED"
  | "EVENT_IMAGE_NOT_FOUND"
  | "EVENT_NOT_FOUND"
  | "IMAGE_UNSUPPORTED"
  | "IMAGE_TOO_LARGE"
  | "INVALID_REQUEST";

const imageProblems: Record<ImageProblem, true> = {
  EVENT_IMAGE_ALT_REQUIRED: true,
  EVENT_IMAGE_NOT_FOUND: true,
  EVENT_NOT_FOUND: true,
  IMAGE_UNSUPPORTED: true,
  IMAGE_TOO_LARGE: true,
  INVALID_REQUEST: true,
};

/** Uploads or replaces the Event image. Left-out alt text and credit keep their current values. */
export async function uploadImage(
  eventId: string,
  file: File,
  description: { alt?: string; credit?: string } = {},
): Promise<{ event: OrganizerEvent } | { problem: ImageProblem }> {
  const result = await uploadEventImage({
    client,
    path: { eventId },
    body: { file, ...description },
  });
  if (result.data) return { event: result.data };
  return { problem: problemFrom(imageProblems, result.error, "Could not upload the image") };
}

export async function describeImage(
  eventId: string,
  body: EventImageDescription,
): Promise<{ event: OrganizerEvent } | { problem: ImageProblem }> {
  const result = await describeEventImage({ client, path: { eventId }, body });
  if (result.data) return { event: result.data };
  return { problem: problemFrom(imageProblems, result.error, "Could not save the image") };
}

export async function removeImage(
  eventId: string,
): Promise<{ event: OrganizerEvent } | { problem: ImageProblem }> {
  const result = await removeEventImage({ client, path: { eventId } });
  if (result.data) return { event: result.data };
  return { problem: problemFrom(imageProblems, result.error, "Could not remove the image") };
}

/** Uploads or replaces the Event's poster. */
export async function uploadPoster(
  eventId: string,
  file: File,
): Promise<{ event: OrganizerEvent } | { problem: ImageProblem }> {
  const result = await uploadEventPoster({ client, path: { eventId }, body: { file } });
  if (result.data) return { event: result.data };
  return { problem: problemFrom(imageProblems, result.error, "Could not upload the poster") };
}

export async function removePoster(
  eventId: string,
): Promise<{ event: OrganizerEvent } | { problem: ImageProblem }> {
  const result = await removeEventPoster({ client, path: { eventId } });
  if (result.data) return { event: result.data };
  return { problem: problemFrom(imageProblems, result.error, "Could not remove the poster") };
}

/** What each Organizer-facing problem means, in one place for every screen. */
export const problemMessages: Record<
  EventProblem | PerformanceProblem | ImageProblem | "failed",
  string
> = {
  EVENT_SLUG_IN_USE: "Another Event already uses this link.",
  EVENT_COPY_REQUIRED: "Add a title, summary and body to the Event before publishing.",
  EVENT_LOCATION_REQUIRED: "Add a venue and address to the Event before publishing.",
  EVENT_IMAGE_ALT_REQUIRED:
    "Describe the Event image in its alt text. Guests can’t see the Event until it has one.",
  EVENT_IMAGE_NOT_FOUND: "The image was removed. Upload it again.",
  IMAGE_UNSUPPORTED: "Choose a JPEG, PNG or WebP image.",
  IMAGE_TOO_LARGE: "The image is too large. Choose a smaller one.",
  EVENT_SLUG_OR_CURRENCY_LOCKED:
    "The link and currency were fixed when the first performance was published. Your other changes weren’t saved.",
  EVENT_HAS_BOOKINGS:
    "This Event has bookings or guests in checkout, so free entry can’t be switched. Your changes weren’t saved.",
  EVENT_NOT_FOUND: "This Event no longer exists.",
  PERFORMANCE_NOT_FOUND: "This performance no longer exists.",
  PERFORMANCE_NOT_PUBLISHED: "Publish the performance before pausing or resuming bookings.",
  PERFORMANCE_HAS_BOOKINGS:
    "This performance has bookings, so it stays public. Pause bookings to stop new ones.",
  PERFORMANCE_PUBLISHED:
    "This performance has been published, so it can’t be deleted. Unpublish it to hide it.",
  PERFORMANCE_LOCKED:
    "This performance has bookings, so its date, time, time zone and location are fixed. Your changes weren’t saved.",
  PERFORMANCE_ALREADY_STARTED:
    "The performance has started, so it can’t be published and its capacity and booking window are fixed.",
  FREE_ENTRY_EVENT:
    "Guests come to a free-entry Event without booking, so there’s nothing to pause.",
  PERFORMANCE_CAPACITY_BELOW_RESERVED:
    "Capacity can’t go below the tickets already reserved. Existing bookings are unchanged.",
  INVALID_REQUEST:
    "The schedule was rejected. Booking must close no later than the start and open before it closes.",
  failed: "The request failed. Check your connection and try again.",
};
