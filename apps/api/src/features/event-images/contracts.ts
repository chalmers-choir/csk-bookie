import { createRoute, type RouteConfig, z } from "@hono/zod-openapi";
import { internalError, invalidRequest } from "~/errors";
import { eventNotFound, publicEventParams } from "~/features/events/contracts";
import { organizerEvent } from "~/features/events/organizer-contracts";
import { focalPoint } from "./event-image";
import { imageContentTypes } from "./image-file";

const version = z
  .string()
  .regex(/^[\w-]{1,64}$/)
  .openapi({ param: { name: "version", in: "path" }, example: "Xq3v9sKd2mPa" });
const eventId = z.uuid().openapi({ param: { name: "eventId", in: "path" } });

export const imageUpload = z
  .object({
    file: z
      .custom<File>((value) => value instanceof File)
      .openapi({
        type: "string",
        format: "binary",
        description: "A JPEG, PNG or WebP file of at most 1.5 MB and 2400 px on each side",
      }),
    alt: z.string().optional().describe("Keeps the current alt text when left out"),
    credit: z.string().optional().describe("Keeps the current credit when left out"),
  })
  .openapi("EventImageUpload");

export const posterUpload = imageUpload.pick({ file: true }).openapi("EventPosterUpload");

export const imageDescription = z
  .strictObject({
    alt: z.string().optional(),
    credit: z.string().nullable().optional(),
    focalPoint: focalPoint.optional(),
  })
  .openapi("EventImageDescription");

function jsonResponse<Schema extends z.ZodType>(description: string, schema: Schema) {
  return { description, content: { "application/json": { schema } } };
}

const imageFile = {
  description: "The image file",
  content: Object.fromEntries(
    imageContentTypes.map((type) => [type, { schema: z.string().openapi({ format: "binary" }) }]),
  ),
};

const staffRoute: Pick<RouteConfig, "tags" | "security"> = {
  tags: ["Organizer Events"],
  security: [{ staffBearer: [] }, { staffCookie: [] }],
};

const staffErrors = {
  400: jsonResponse("Invalid request", invalidRequest),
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

const imageConflict = jsonResponse(
  "A published Event's image needs alt text",
  z.object({ code: z.literal("EVENT_IMAGE_ALT_REQUIRED") }),
);
const eventOrImageNotFound = jsonResponse(
  "Event or image unavailable",
  z.object({ code: z.enum(["EVENT_NOT_FOUND", "EVENT_IMAGE_NOT_FOUND"]) }),
);

const unusableFile = jsonResponse(
  "Invalid request, or not a JPEG, PNG or WebP image",
  z.object({ code: z.enum(["INVALID_REQUEST", "IMAGE_UNSUPPORTED"]) }),
);
const fileTooLarge = jsonResponse(
  "The file or its dimensions are too large",
  z.object({ code: z.literal("IMAGE_TOO_LARGE") }),
);

const posterPath = "/api/staff/events/{eventId}/poster";
const imagePath = "/api/staff/events/{eventId}/image";

export const uploadEventImageRoute = createRoute({
  ...staffRoute,
  method: "put",
  path: imagePath,
  operationId: "uploadEventImage",
  description: "Upload or replace the Event's image. A new image gets a new URL.",
  request: {
    params: z.object({ eventId }),
    body: { required: true, content: { "multipart/form-data": { schema: imageUpload } } },
  },
  responses: {
    ...staffErrors,
    200: jsonResponse("Updated Event", organizerEvent),
    400: unusableFile,
    404: jsonResponse("Event unavailable", eventNotFound),
    409: imageConflict,
    413: fileTooLarge,
  },
});

export const describeEventImageRoute = createRoute({
  ...staffRoute,
  method: "patch",
  path: imagePath,
  operationId: "describeEventImage",
  description: "Change the image's alt text, credit or focal point. Its URL stays the same.",
  request: {
    params: z.object({ eventId }),
    body: { required: true, content: { "application/json": { schema: imageDescription } } },
  },
  responses: {
    ...staffErrors,
    200: jsonResponse("Updated Event", organizerEvent),
    404: eventOrImageNotFound,
    409: imageConflict,
  },
});

export const removeEventImageRoute = createRoute({
  ...staffRoute,
  method: "delete",
  path: imagePath,
  operationId: "removeEventImage",
  request: { params: z.object({ eventId }) },
  responses: {
    ...staffErrors,
    200: jsonResponse("Updated Event", organizerEvent),
    404: jsonResponse("Event unavailable", eventNotFound),
  },
});

export const getOrganizerEventImageRoute = createRoute({
  ...staffRoute,
  method: "get",
  path: `${imagePath}/{version}`,
  operationId: "getOrganizerEventImage",
  description: "The Event's image, also while the Event is a draft.",
  request: { params: z.object({ eventId, version }) },
  responses: {
    ...staffErrors,
    200: imageFile,
    404: eventOrImageNotFound,
  },
});

export const getPublicEventImageRoute = createRoute({
  method: "get",
  path: "/api/events/{slug}/image/{version}",
  operationId: "getPublicEventImage",
  description:
    "A published Event's image. Each version is immutable. Unpublished Events answer 404.",
  request: { params: publicEventParams.extend({ version }) },
  responses: {
    200: imageFile,
    400: jsonResponse("Invalid request", invalidRequest),
    404: jsonResponse("Event or image unavailable", eventNotFound),
    500: jsonResponse("The request failed", internalError),
  },
});

export const uploadEventPosterRoute = createRoute({
  ...staffRoute,
  method: "put",
  path: posterPath,
  operationId: "uploadEventPoster",
  description: "Upload or replace the Event's poster. A new poster gets a new URL.",
  request: {
    params: z.object({ eventId }),
    body: { required: true, content: { "multipart/form-data": { schema: posterUpload } } },
  },
  responses: {
    ...staffErrors,
    200: jsonResponse("Updated Event", organizerEvent),
    400: unusableFile,
    404: jsonResponse("Event unavailable", eventNotFound),
    413: fileTooLarge,
  },
});

export const removeEventPosterRoute = createRoute({
  ...staffRoute,
  method: "delete",
  path: posterPath,
  operationId: "removeEventPoster",
  request: { params: z.object({ eventId }) },
  responses: {
    ...staffErrors,
    200: jsonResponse("Updated Event", organizerEvent),
    404: jsonResponse("Event unavailable", eventNotFound),
  },
});

export const getOrganizerEventPosterRoute = createRoute({
  ...staffRoute,
  method: "get",
  path: `${posterPath}/{version}`,
  operationId: "getOrganizerEventPoster",
  description: "The Event's poster, also while the Event is a draft.",
  request: { params: z.object({ eventId, version }) },
  responses: { ...staffErrors, 200: imageFile, 404: eventOrImageNotFound },
});

export const getPublicEventPosterRoute = createRoute({
  method: "get",
  path: "/api/events/{slug}/poster/{version}",
  operationId: "getPublicEventPoster",
  description:
    "A published Event's poster. Each version is immutable. Unpublished Events answer 404.",
  request: { params: publicEventParams.extend({ version }) },
  responses: {
    200: imageFile,
    400: jsonResponse("Invalid request", invalidRequest),
    404: jsonResponse("Event or poster unavailable", eventNotFound),
    500: jsonResponse("The request failed", internalError),
  },
});
