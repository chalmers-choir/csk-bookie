import { createRoute, type RouteConfig, z } from "@hono/zod-openapi";
import { internalError, invalidRequest } from "~/errors";
import { directionsText } from "~/features/events/contracts";

export const venueInput = z
  .strictObject({
    name: z.string().trim().min(1).max(200).openapi({ example: "Vasaaulan" }),
    address: z.string().trim().min(1).max(200).openapi({ example: "Hörsalsvägen 1, Göteborg" }),
    directions: directionsText
      .nullable()
      .describe("How guests find the way, as plain text. Null or blank for none."),
  })
  .openapi("VenueInput");

export const venue = z
  .strictObject({
    id: z.uuid(),
    name: z.string(),
    address: z.string(),
    directions: z.string().nullable(),
  })
  .openapi("Venue");

export type VenueInput = z.infer<typeof venueInput>;

function jsonResponse<Schema extends z.ZodType>(description: string, schema: Schema) {
  return { description, content: { "application/json": { schema } } };
}

const staffRoute: Pick<RouteConfig, "tags" | "security"> = {
  tags: ["Venues"],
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
const venueNotFound = jsonResponse(
  "Venue unavailable",
  z.object({ code: z.literal("VENUE_NOT_FOUND") }),
);
const nameInUse = jsonResponse(
  "Another Venue has this name",
  z.object({ code: z.literal("VENUE_NAME_IN_USE") }),
);

const body = { required: true, content: { "application/json": { schema: venueInput } } };
const params = z.object({ venueId: z.uuid().openapi({ param: { name: "venueId", in: "path" } }) });
const listPath = "/api/staff/venues";
const venuePath = "/api/staff/venues/{venueId}";

export const listVenuesRoute = createRoute({
  ...staffRoute,
  method: "get",
  path: listPath,
  operationId: "listVenues",
  responses: { ...staffErrors, 200: jsonResponse("Venues by name", z.array(venue)) },
});

export const createVenueRoute = createRoute({
  ...staffRoute,
  method: "post",
  path: listPath,
  operationId: "createVenue",
  request: { body },
  responses: { ...staffErrors, 201: jsonResponse("Created Venue", venue), 409: nameInUse },
});

export const updateVenueRoute = createRoute({
  ...staffRoute,
  method: "put",
  path: venuePath,
  operationId: "updateVenue",
  description: "Events that already use the Venue keep the values they copied.",
  request: { params, body },
  responses: {
    ...staffErrors,
    200: jsonResponse("Updated Venue", venue),
    404: venueNotFound,
    409: nameInUse,
  },
});

export const deleteVenueRoute = createRoute({
  ...staffRoute,
  method: "delete",
  path: venuePath,
  operationId: "deleteVenue",
  description: "Events that already use the Venue keep the values they copied.",
  request: { params },
  responses: { ...staffErrors, 204: { description: "Deleted" }, 404: venueNotFound },
});
