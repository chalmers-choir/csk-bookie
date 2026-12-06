import { createRoute, type RouteConfig, z } from "@hono/zod-openapi";
import { internalError, invalidRequest } from "~/errors";
import { eventNotFound, eventSlugPattern, publicEvent } from "./contracts";
import { priceClasses } from "./price-classes";
import { eventLocalTimePattern } from "./schedule";

const localTime = z.string().regex(eventLocalTimePattern).openapi({ example: "2027-04-02T19:00" });
const eventScheduleInput = z
  .strictObject({
    timeZone: z.string().min(1).openapi({ example: "Europe/Stockholm" }),
    startsAtLocal: localTime,
    bookingOpensAtLocal: localTime.nullable().describe("Null allows bookings from publication."),
    bookingClosesAtLocal: localTime
      .nullable()
      .describe("Null closes booking at performance start."),
  })
  .openapi("OrganizerEventScheduleInput");

const eventSchedule = z
  .object({
    timeZone: z.string(),
    startsAtLocal: z.string().openapi({ example: "2027-04-02T19:00" }),
    bookingOpensAtLocal: z.string().nullable(),
    bookingClosesAtLocal: z.string().nullable(),
  })
  .describe(
    "The schedule as minute-precision wall times in the Event zone, as Organizers enter it.",
  )
  .openapi("OrganizerEventSchedule");

const nonnegativeInt = z.number().int().nonnegative().max(2_147_483_647);

export const organizerEventInput = z.strictObject({
  slug: z.string().regex(eventSlugPattern),
  title: z.string().trim(),
  description: z.string().trim(),
  venue: z.string().trim().min(1),
  schedule: eventScheduleInput,
  capacity: nonnegativeInt,
  priceClasses,
  allowReservations: z.boolean().optional(),
  currency: z.string().regex(/^[A-Z]{3}$/),
});
const addPerformance = organizerEventInput
  .pick({ venue: true, schedule: true, capacity: true })
  .extend({
    concertId: z.uuid(),
  });
const createOrganizerEventInput = z.union([organizerEventInput, addPerformance]);
export const organizerEventPatch = organizerEventInput.partial();

export const organizerEvent = publicEvent
  .extend({
    id: z.uuid(),
    concertId: z.uuid(),
    concertSlug: z.string(),
    concertHasBeenPublished: z.boolean(),
    status: z.enum(["draft", "published"]),
    bookingsPaused: z.boolean(),
    capacity: nonnegativeInt,
    reservedTicketCount: z.number().int().nonnegative(),
    hasBookings: z.boolean(),
    hasBeenPublished: z.boolean(),
    publicPath: z.string().nullable().openapi({ example: "/events/winter-concert" }),
    schedule: eventSchedule,
  })
  .openapi("OrganizerEvent");

export type OrganizerEvent = z.infer<typeof organizerEvent>;
export type OrganizerEventInput = z.infer<typeof createOrganizerEventInput>;
export type OrganizerEventPatch = z.infer<typeof organizerEventPatch>;

const eventConflict = z
  .object({
    code: z.enum([
      "EVENT_SLUG_IN_USE",
      "EVENT_COPY_REQUIRED",
      "EVENT_NOT_PUBLISHED",
      "EVENT_HAS_BOOKINGS",
      "EVENT_SLUG_OR_CURRENCY_LOCKED",
      "EVENT_PERFORMANCE_LOCKED",
      "EVENT_ALREADY_STARTED",
      "EVENT_CAPACITY_BELOW_RESERVED",
    ]),
  })
  .openapi("OrganizerEventConflict");

export type EventConflictCode = z.infer<typeof eventConflict>["code"];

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

const staffErrors = {
  400: jsonResponse("Invalid request or Event schedule", invalidRequest),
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

const detailErrors = { ...staffErrors, 404: jsonResponse("Event unavailable", eventNotFound) };
const conflict = jsonResponse("The Event conflicts with the requested change", eventConflict);
const listPath = "/api/staff/events";
const detailPath = "/api/staff/events/{eventId}";

export const listOrganizerEventsRoute = createRoute({
  ...staffRoute,
  method: "get",
  path: listPath,
  operationId: "listOrganizerEvents",
  responses: { ...staffErrors, 200: jsonResponse("Organizer Events", z.array(organizerEvent)) },
});

export const getOrganizerEventRoute = createRoute({
  ...staffRoute,
  method: "get",
  path: detailPath,
  operationId: "getOrganizerEvent",
  request: eventParams,
  responses: { ...detailErrors, 200: jsonResponse("Organizer Event", organizerEvent) },
});

export const previewOrganizerEventRoute = createRoute({
  ...staffRoute,
  method: "get",
  path: `${detailPath}/preview`,
  operationId: "previewOrganizerEvent",
  request: eventParams,
  responses: { ...detailErrors, 200: jsonResponse("Private guest-layout Event data", publicEvent) },
});

export const createOrganizerEventRoute = createRoute({
  ...staffRoute,
  method: "post",
  path: listPath,
  operationId: "createOrganizerEvent",
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: createOrganizerEventInput } },
    },
  },
  responses: { ...detailErrors, 201: jsonResponse("Created draft", organizerEvent), 409: conflict },
});

export const updateOrganizerEventRoute = createRoute({
  ...staffRoute,
  method: "patch",
  path: detailPath,
  operationId: "updateOrganizerEvent",
  request: {
    ...eventParams,
    body: { required: true, content: { "application/json": { schema: organizerEventPatch } } },
  },
  responses: { ...detailErrors, 200: jsonResponse("Updated Event", organizerEvent), 409: conflict },
});

function organizerActionRoute<Action extends string>(action: Action, operationId: string) {
  return createRoute({
    ...staffRoute,
    method: "post",
    path: `${detailPath}/${action}` as const,
    operationId,
    request: eventParams,
    responses: {
      ...detailErrors,
      200: jsonResponse("Updated Event", organizerEvent),
      409: conflict,
    },
  });
}

export const organizerEventActionRoutes = {
  publish: organizerActionRoute("publish", "publishOrganizerEvent"),
  unpublish: organizerActionRoute("unpublish", "unpublishOrganizerEvent"),
  pause: organizerActionRoute("pause", "pauseOrganizerEventBookings"),
  resume: organizerActionRoute("resume", "resumeOrganizerEventBookings"),
};

export const publishPerformancesRoute = createRoute({
  ...staffRoute,
  method: "post",
  path: "/api/staff/concerts/{concertId}/publish",
  operationId: "publishPerformances",
  request: {
    params: z.object({ concertId: z.uuid() }),
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.strictObject({ performanceIds: z.array(z.uuid()).min(1) }),
        },
      },
    },
  },
  responses: {
    ...detailErrors,
    200: jsonResponse("Published Performances", z.array(organizerEvent)),
    409: conflict,
  },
});
