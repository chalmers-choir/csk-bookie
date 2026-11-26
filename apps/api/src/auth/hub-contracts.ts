import { createRoute, z } from "@hono/zod-openapi";
import { internalError } from "~/errors";

export const hubSignInPath = "/api/staff/hub/sign-in";
export const hubCallbackPath = "/api/staff/hub/callback";
export const hubCredential = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const hubAvailabilityRoute = createRoute({
  method: "get",
  path: "/api/staff/hub",
  operationId: "getHubSignInAvailability",
  responses: {
    200: {
      description: "Whether CSK Hub sign-in is configured",
      content: { "application/json": { schema: z.object({ enabled: z.boolean() }) } },
    },
  },
});

export const hubRedeemRoute = createRoute({
  method: "post",
  path: "/api/staff/hub/redeem",
  operationId: "redeemHubSignIn",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.object({ code: hubCredential, verifier: hubCredential }),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Bookie Organizer bearer session",
      content: { "application/json": { schema: z.object({ token: z.string() }) } },
    },
    400: {
      description: "Invalid exchange request",
      content: {
        "application/json": { schema: z.object({ code: z.literal("INVALID_REQUEST") }) },
      },
    },
    401: {
      description: "The sign-in code could not be used",
      content: {
        "application/json": { schema: z.object({ code: z.literal("HUB_CODE_INVALID") }) },
      },
    },
    404: { description: "CSK Hub sign-in is disabled" },
    500: {
      description: "The request failed",
      content: { "application/json": { schema: internalError } },
    },
  },
});
