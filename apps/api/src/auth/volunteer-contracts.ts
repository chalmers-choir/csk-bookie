import { createRoute, type RouteConfig, z } from "@hono/zod-openapi";
import { internalError, invalidRequest } from "~/errors";
import { eventNotFound, freeEntryEvent } from "~/features/events/contracts";
import { staffRoles } from "./staff";

function jsonResponse<Schema extends z.ZodType>(description: string, schema: Schema) {
  return { description, content: { "application/json": { schema } } };
}

const signInCode = z.string().max(64).openapi({
  description: "Volunteer sign-in code. Case, spaces and dashes are ignored.",
  example: "K7QM-2XRP-9DTW-HC4N",
});

const doorStaffGrant = z
  .strictObject({
    id: z.uuid(),
    eventId: z.uuid(),
    performanceIds: z.array(z.uuid()),
    displayName: z.string(),
    status: z.enum(["active", "expired", "revoked"]),
    issuedAt: z.iso.datetime(),
    expiresAt: z.iso.datetime().describe("Latest assigned Performance start plus six hours"),
    revokedAt: z.iso.datetime().nullable(),
  })
  .openapi("DoorStaffGrant");

const issuedDoorStaffGrant = z
  .strictObject({
    grant: doorStaffGrant,
    code: signInCode.describe("Shown only in this response. Bookie stores a digest."),
  })
  .openapi("IssuedDoorStaffGrant");

const signInCodeInvalid = z.object({ code: z.literal("SIGN_IN_CODE_INVALID") });
const signInRateLimited = z.object({ code: z.literal("SIGN_IN_RATE_LIMITED") });

export const volunteerSignInRoute = createRoute({
  method: "post",
  path: "/api/staff/sign-in",
  operationId: "signInVolunteer",
  description:
    "Start a session for a Door Staff grant or redeem a one-time Organizer code in Vercel Preview. A new Volunteer sign-in ends the grant's previous session. Failed attempts are rate limited per client.",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.strictObject({
            code: signInCode.describe("Volunteer sign-in code or one-time Preview Organizer code"),
            transport: z.enum(["cookie", "bearer"]),
          }),
        },
      },
    },
  },
  responses: {
    200: jsonResponse(
      "Sets an HTTP-only session cookie or returns an opaque bearer token",
      z.object({
        role: z.enum(staffRoles),
        token: z.string().optional().describe("Present for bearer sign-in only"),
      }),
    ),
    400: jsonResponse("Invalid sign-in request", invalidRequest),
    401: jsonResponse(
      "The code is unknown, rotated, revoked, expired or already used",
      signInCodeInvalid,
    ),
    429: {
      ...jsonResponse("Too many failed sign-in attempts", signInRateLimited),
      headers: z.object({ "Retry-After": z.string() }),
    },
    500: jsonResponse("The request failed", internalError),
  },
});

export const staffSignOutRoute = createRoute({
  method: "post",
  path: "/api/staff/sign-out",
  operationId: "signOutStaff",
  description: "End the current staff session. A Volunteer sign-in code stays usable.",
  security: [{ staffBearer: [] }, { staffCookie: [] }, {}],
  responses: {
    204: { description: "No session remains for the presented credential" },
    500: jsonResponse("The request failed", internalError),
  },
});

const organizerRoute: Pick<RouteConfig, "tags" | "security"> = {
  tags: ["Door Staff grants"],
  security: [{ staffBearer: [] }, { staffCookie: [] }],
};

const organizerErrors = {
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

const grantNotFound = jsonResponse(
  "Door Staff grant not found",
  z.object({ code: z.literal("DOOR_STAFF_GRANT_NOT_FOUND") }),
);

const grantPath = "/api/staff/door-staff-grants";
const grantParams = {
  params: z.object({
    grantId: z.uuid().openapi({ param: { name: "grantId", in: "path" } }),
  }),
};

export const listDoorStaffGrantsRoute = createRoute({
  ...organizerRoute,
  method: "get",
  path: grantPath,
  operationId: "listDoorStaffGrants",
  request: {
    query: z.object({
      eventId: z.uuid().openapi({ param: { name: "eventId", in: "query" } }),
    }),
  },
  responses: {
    ...organizerErrors,
    200: jsonResponse("Volunteer grants for the Event, newest first", z.array(doorStaffGrant)),
    404: jsonResponse("Event not found", eventNotFound),
  },
});

export const issueDoorStaffGrantRoute = createRoute({
  ...organizerRoute,
  method: "post",
  path: grantPath,
  operationId: "issueDoorStaffGrant",
  description:
    "Issue a named Door Staff grant and its Volunteer sign-in code for selected Performances of one Event.",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.strictObject({
            eventId: z.uuid(),
            performanceIds: z.array(z.uuid()).min(1),
            displayName: z.string().trim().min(1).max(80),
          }),
        },
      },
    },
  },
  responses: {
    ...organizerErrors,
    201: jsonResponse("Grant issued", issuedDoorStaffGrant),
    404: jsonResponse("Event not found", eventNotFound),
    409: jsonResponse(
      "Every selected Performance started more than six hours ago, or the Event is free entry",
      z.union([z.object({ code: z.literal("EVENT_ACCESS_ENDED") }), freeEntryEvent]),
    ),
  },
});

export const rotateDoorStaffGrantRoute = createRoute({
  ...organizerRoute,
  method: "post",
  path: `${grantPath}/{grantId}/rotate`,
  operationId: "rotateDoorStaffGrantCode",
  description:
    "Replace the sign-in code and end the active session. The grant, cutoff and Staff Actor stay the same.",
  request: grantParams,
  responses: {
    ...organizerErrors,
    200: jsonResponse("New code issued", issuedDoorStaffGrant),
    404: grantNotFound,
    409: jsonResponse(
      "The grant is revoked or past its cutoff",
      z.object({ code: z.literal("DOOR_STAFF_GRANT_INACTIVE") }),
    ),
  },
});

export const revokeDoorStaffGrantRoute = createRoute({
  ...organizerRoute,
  method: "post",
  path: `${grantPath}/{grantId}/revoke`,
  operationId: "revokeDoorStaffGrant",
  description:
    "Revoke the grant and end its session. Payments and check-ins keep their Staff Actor.",
  request: grantParams,
  responses: {
    ...organizerErrors,
    200: jsonResponse("Grant revoked", doorStaffGrant),
    404: grantNotFound,
  },
});

export const updateDoorStaffAssignmentsRoute = createRoute({
  ...organizerRoute,
  method: "patch",
  path: `${grantPath}/{grantId}`,
  operationId: "updateDoorStaffAssignments",
  request: {
    ...grantParams,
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
    ...organizerErrors,
    200: jsonResponse("Performance assignments updated", doorStaffGrant),
    404: grantNotFound,
    409: jsonResponse(
      "The code has been revoked, or the Event is free entry",
      z.union([z.object({ code: z.literal("DOOR_STAFF_GRANT_INACTIVE") }), freeEntryEvent]),
    ),
  },
});
