import { createRoute, type RouteConfig, z } from "@hono/zod-openapi";
import { internalError, invalidRequest } from "~/errors";
import { optionalEventImage, optionalEventPoster } from "~/features/event-images/event-image";
import { bookingStates } from "./booking-state";
import {
  directionsInput,
  eventNotFound,
  eventSlugPattern,
  location,
  performanceNotFound,
  performanceParams,
  publicEvent,
} from "./contracts";
import { currencyCode, priceClasses } from "./price-classes";
import { eventLocalTimePattern } from "./schedule";
import { subchoir, subchoirs } from "./subchoirs";

const localTime = z.string().regex(eventLocalTimePattern).openapi({ example: "2027-04-02T19:00" });
const scheduleInput = z
  .strictObject({
    timeZone: z.string().min(1).openapi({ example: "Europe/Stockholm" }),
    startsAtLocal: localTime,
    bookingOpensAtLocal: localTime.nullable().describe("Null allows bookings from publication."),
    bookingClosesAtLocal: localTime
      .nullable()
      .describe("Null closes booking at performance start."),
  })
  .openapi("PerformanceScheduleInput");

const schedule = z
  .object({
    timeZone: z.string(),
    startsAtLocal: z.string().openapi({ example: "2027-04-02T19:00" }),
    bookingOpensAtLocal: z.string().nullable(),
    bookingClosesAtLocal: z.string().nullable(),
  })
  .describe(
    "The schedule as minute-precision wall times in the Performance zone, as Organizers enter it.",
  )
  .openapi("PerformanceSchedule");

const nonnegativeInt = z.number().int().nonnegative().max(2_147_483_647);

const eventFields = z.strictObject({
  slug: z.string().regex(eventSlugPattern),
  title: z.string().trim(),
  summary: z
    .string()
    .trim()
    .describe("One or two sentences for cards and the top of the guest page"),
  body: z.string().trim().describe("Plain-text paragraphs separated by blank lines"),
  paymentNote: z
    .string()
    .trim()
    .nullable()
    .optional()
    .describe("How else guests can pay. An empty note is stored as null."),
  venue: z.string().trim().optional().describe("Required before a Performance is published"),
  address: z.string().trim().optional().describe("Required before a Performance is published"),
  directions: directionsInput,
  freeEntry: z
    .boolean()
    .optional()
    .describe(
      "Guests attend without a Booking. A Free-entry Event has no Price classes, reservations or currency. Switching is refused once the Event has Bookings or Seat holds.",
    ),
  priceClasses: priceClasses.describe("At least one unless free entry. Omit for free entry."),
  allowOnline: z.boolean().optional(),
  allowReservations: z.boolean().optional(),
  currency: currencyCode
    .nullable()
    .describe("Required unless free entry. Omit or null for free entry."),
  subchoirs: subchoirs.optional().describe("The performing Subchoirs. Defaults to none."),
});

export const organizerEventInput = eventFields
  .partial({ priceClasses: true, currency: true })
  .openapi("OrganizerEventInput");
export const organizerEventPatch = eventFields.partial().openapi("OrganizerEventPatch");

export const performanceInput = z
  .strictObject({
    locationOverride: location
      .extend({ directions: directionsInput })
      .nullable()
      .optional()
      .describe("A Location that replaces the Event's. Null or absent uses the Event's."),
    schedule: scheduleInput,
    capacity: nonnegativeInt
      .optional()
      .describe("Required for a ticketed Event. Omit for a Free-entry Event."),
  })
  .openapi("PerformanceInput");
export const performancePatch = performanceInput.partial().openapi("PerformancePatch");

export const organizerPerformance = z
  .strictObject({
    id: z.uuid(),
    eventId: z.uuid(),
    locationOverride: location.extend({ directions: z.string().nullable() }).nullable(),
    venue: z.string().describe("The venue of the Performance's Location, after any override"),
    address: z.string().describe("The address of the Performance's Location, after any override"),
    directions: z
      .string()
      .nullable()
      .describe("How guests find the Performance's Location, after any override"),
    startsAt: z.iso.datetime(),
    timeZone: z.string(),
    bookingOpensAt: z.iso.datetime().nullable(),
    bookingClosesAt: z.iso.datetime().nullable(),
    schedule,
    capacity: nonnegativeInt.nullable().describe("Null for a Free-entry Event"),
    status: z.enum(["draft", "published"]),
    bookingsPaused: z.boolean(),
    bookingState: z.enum(bookingStates).nullable().describe("Null for a Free-entry Event"),
    started: z.boolean(),
    reservedTicketCount: z.number().int().nonnegative(),
    hasBookings: z.boolean(),
    hasBeenPublished: z.boolean(),
  })
  .openapi("OrganizerPerformance");

export const organizerEvent = z
  .strictObject({
    id: z.uuid(),
    slug: z.string(),
    title: z.string(),
    summary: z.string(),
    body: z.string(),
    paymentNote: z.string().nullable(),
    venue: z.string(),
    address: z.string(),
    directions: z.string().nullable(),
    image: optionalEventImage,
    poster: optionalEventPoster,
    freeEntry: z.boolean(),
    priceClasses: z.array(priceClasses.element),
    allowOnline: z.boolean(),
    allowReservations: z.boolean(),
    currency: z.string().nullable().describe("Null for a Free-entry Event"),
    subchoirs: z.array(subchoir).describe("Performing Subchoirs in the Choir website's order"),
    hasBeenPublished: z
      .boolean()
      .describe("Set when any Performance is first published. Fixes the link and currency."),
    publicPath: z
      .string()
      .nullable()
      .describe("Null until a Performance is published")
      .openapi({ example: "/events/winter-concert" }),
    performances: z.array(organizerPerformance).describe("In start order"),
  })
  .openapi("OrganizerEvent");

export type OrganizerEvent = z.infer<typeof organizerEvent>;
export type OrganizerPerformance = z.infer<typeof organizerPerformance>;
export type OrganizerEventInput = z.infer<typeof organizerEventInput>;
export type OrganizerEventPatch = z.infer<typeof organizerEventPatch>;
export type PerformanceInput = z.infer<typeof performanceInput>;
export type PerformancePatch = z.infer<typeof performancePatch>;

const eventConflict = z
  .object({
    code: z.enum([
      "EVENT_SLUG_IN_USE",
      "EVENT_COPY_REQUIRED",
      "EVENT_LOCATION_REQUIRED",
      "EVENT_SLUG_OR_CURRENCY_LOCKED",
      "EVENT_HAS_BOOKINGS",
    ]),
  })
  .openapi("OrganizerEventConflict");

const performanceConflict = z
  .object({
    code: z.enum([
      "EVENT_COPY_REQUIRED",
      "EVENT_LOCATION_REQUIRED",
      "EVENT_IMAGE_ALT_REQUIRED",
      "PERFORMANCE_NOT_PUBLISHED",
      "PERFORMANCE_HAS_BOOKINGS",
      "PERFORMANCE_PUBLISHED",
      "PERFORMANCE_LOCKED",
      "PERFORMANCE_ALREADY_STARTED",
      "PERFORMANCE_CAPACITY_BELOW_RESERVED",
      "FREE_ENTRY_EVENT",
    ]),
  })
  .openapi("OrganizerPerformanceConflict");

export type EventConflictCode = z.infer<typeof eventConflict>["code"];
export type PerformanceConflictCode = z.infer<typeof performanceConflict>["code"];

const staffRoute: Pick<RouteConfig, "tags" | "security"> = {
  tags: ["Organizer Events"],
  security: [{ staffBearer: [] }, { staffCookie: [] }],
};

const eventParams = {
  params: z.object({ eventId: z.uuid().openapi({ param: { name: "eventId", in: "path" } }) }),
};

function jsonResponse<Schema extends z.ZodType>(description: string, schema: Schema) {
  return { description, content: { "application/json": { schema } } };
}

function jsonBody<Schema extends z.ZodType>(schema: Schema) {
  return { required: true, content: { "application/json": { schema } } };
}

const staffErrors = {
  400: jsonResponse("Invalid request or schedule", invalidRequest),
  401: jsonResponse(
    "No active staff session",
    z.object({ code: z.literal("STAFF_SESSION_REQUIRED") }),
  ),
  403: jsonResponse(
    "Organizer role required",
    z.object({ code: z.literal("STAFF_ACCESS_DENIED") }),
  ),
  500: jsonResponse("The request failed", internalError),
};

const eventErrors = { ...staffErrors, 404: jsonResponse("Event unavailable", eventNotFound) };
const performanceErrors = {
  ...staffErrors,
  404: jsonResponse("Performance unavailable", performanceNotFound),
};
const eventConflictResponse = jsonResponse(
  "The Event conflicts with the requested change",
  eventConflict,
);
const performanceConflictResponse = jsonResponse(
  "The Performance conflicts with the requested change",
  performanceConflict,
);
const listPath = "/api/staff/events";
const eventPath = "/api/staff/events/{eventId}";
const performancePath = "/api/staff/performances/{performanceId}";

export const listOrganizerEventsRoute = createRoute({
  ...staffRoute,
  method: "get",
  path: listPath,
  operationId: "listOrganizerEvents",
  responses: {
    ...staffErrors,
    200: jsonResponse("Events with their Performances", z.array(organizerEvent)),
  },
});

export const getOrganizerEventRoute = createRoute({
  ...staffRoute,
  method: "get",
  path: eventPath,
  operationId: "getOrganizerEvent",
  request: eventParams,
  responses: { ...eventErrors, 200: jsonResponse("Event with its Performances", organizerEvent) },
});

export const previewOrganizerEventRoute = createRoute({
  ...staffRoute,
  method: "get",
  path: `${eventPath}/preview`,
  operationId: "previewOrganizerEvent",
  request: eventParams,
  responses: {
    ...eventErrors,
    200: jsonResponse("The guest page data, including draft Performances", publicEvent),
  },
});

export const createOrganizerEventRoute = createRoute({
  ...staffRoute,
  method: "post",
  path: listPath,
  operationId: "createOrganizerEvent",
  request: { body: jsonBody(organizerEventInput) },
  responses: {
    ...staffErrors,
    201: jsonResponse("Created Event", organizerEvent),
    409: eventConflictResponse,
  },
});

export const updateOrganizerEventRoute = createRoute({
  ...staffRoute,
  method: "patch",
  path: eventPath,
  operationId: "updateOrganizerEvent",
  request: { ...eventParams, body: jsonBody(organizerEventPatch) },
  responses: {
    ...eventErrors,
    200: jsonResponse("Updated Event", organizerEvent),
    409: eventConflictResponse,
  },
});

export const publishPerformancesRoute = createRoute({
  ...staffRoute,
  method: "post",
  path: `${eventPath}/publish`,
  operationId: "publishPerformances",
  description: "Publish several draft Performances of one Event together.",
  request: {
    ...eventParams,
    body: jsonBody(z.strictObject({ performanceIds: z.array(z.uuid()).min(1) })),
  },
  responses: {
    ...eventErrors,
    200: jsonResponse("Updated Event", organizerEvent),
    409: performanceConflictResponse,
  },
});

export const createPerformanceRoute = createRoute({
  ...staffRoute,
  method: "post",
  path: `${eventPath}/performances`,
  operationId: "createPerformance",
  request: { ...eventParams, body: jsonBody(performanceInput) },
  responses: {
    ...eventErrors,
    201: jsonResponse("Created draft Performance", organizerPerformance),
  },
});

export const updatePerformanceRoute = createRoute({
  ...staffRoute,
  method: "patch",
  path: performancePath,
  operationId: "updatePerformance",
  request: { params: performanceParams, body: jsonBody(performancePatch) },
  responses: {
    ...performanceErrors,
    200: jsonResponse("Updated Performance", organizerPerformance),
    409: performanceConflictResponse,
  },
});

export const deletePerformanceRoute = createRoute({
  ...staffRoute,
  method: "delete",
  path: performancePath,
  operationId: "deletePerformance",
  description: "Delete a draft Performance that has never been published.",
  request: { params: performanceParams },
  responses: {
    ...performanceErrors,
    204: { description: "Deleted" },
    409: performanceConflictResponse,
  },
});

function performanceActionRoute<Action extends string>(action: Action, operationId: string) {
  return createRoute({
    ...staffRoute,
    method: "post",
    path: `${performancePath}/${action}` as const,
    operationId,
    request: { params: performanceParams },
    responses: {
      ...performanceErrors,
      200: jsonResponse("Updated Performance", organizerPerformance),
      409: performanceConflictResponse,
    },
  });
}

export const performanceActionRoutes = {
  publish: performanceActionRoute("publish", "publishPerformance"),
  unpublish: performanceActionRoute("unpublish", "unpublishPerformance"),
  pause: performanceActionRoute("pause", "pausePerformanceBookings"),
  resume: performanceActionRoute("resume", "resumePerformanceBookings"),
};

export type PerformanceAction = keyof typeof performanceActionRoutes;
