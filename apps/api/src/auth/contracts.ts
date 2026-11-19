import { createRoute, z } from "@hono/zod-openapi";
import { createMiddleware } from "hono/factory";
import { internalError } from "~/errors";
import { staffRoles } from "./staff";

const staffAssignment = z.object({ role: z.enum(staffRoles) });
const staffSession = staffAssignment.extend({
  staffId: z
    .uuid()
    .describe("The signed-in Staff Actor, as recorded on payments, check-ins and undos"),
});

export const staffSessionRoute = createRoute({
  method: "get",
  path: "/api/staff/session",
  operationId: "getStaffSession",
  security: [{ staffBearer: [] }, { staffCookie: [] }],
  responses: {
    200: {
      description: "Current staff assignment",
      content: { "application/json": { schema: staffSession } },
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

export const localStaffSignInRoute = createRoute({
  method: "post",
  path: "/api/staff/dev/sign-in",
  operationId: "signInLocalStaff",
  description: "Available only when local staff sign-in is explicitly enabled.",
  middleware: createMiddleware(async (c, next) => {
    c.header("Cache-Control", "no-store");
    const contentType = c.req.header("content-type")?.split(";")[0]?.trim();
    if (contentType !== "application/json") return c.json({ code: "INVALID_REQUEST" }, 400);
    await next();
  }),
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: staffAssignment.extend({ transport: z.enum(["cookie", "bearer"]) }),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Sets an HTTP-only session cookie or returns an opaque bearer token",
      content: {
        "application/json": {
          schema: staffAssignment.extend({
            token: z.string().optional().describe("Present for bearer sign-in only"),
          }),
        },
      },
    },
    400: {
      description: "Invalid sign-in request",
      content: {
        "application/json": { schema: z.object({ code: z.literal("INVALID_REQUEST") }) },
      },
    },
    404: { description: "Local sign-in is disabled" },
    503: {
      description: "Local staff fixtures have not been seeded",
      content: {
        "application/json": { schema: z.object({ code: z.literal("LOCAL_STAFF_NOT_SEEDED") }) },
      },
    },
    500: {
      description: "The request failed",
      content: { "application/json": { schema: internalError } },
    },
  },
});
