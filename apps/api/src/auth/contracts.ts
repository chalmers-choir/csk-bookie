import { createRoute, z } from "@hono/zod-openapi";
import { internalError } from "../errors";
import { staffRoles } from "./staff";

export const staffSessionRoute = createRoute({
  method: "get",
  path: "/api/staff/session",
  operationId: "getStaffSession",
  responses: {
    200: {
      description: "Current staff assignment",
      content: { "application/json": { schema: z.object({ role: z.enum(staffRoles) }) } },
    },
    401: {
      description: "No active staff session",
      content: {
        "application/json": { schema: z.object({ code: z.literal("STAFF_SESSION_REQUIRED") }) },
      },
    },
    500: {
      description: "The request failed",
      content: { "application/json": { schema: internalError } },
    },
  },
});
