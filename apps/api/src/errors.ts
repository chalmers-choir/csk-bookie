import { z } from "@hono/zod-openapi";

export const invalidRequest = z.object({ code: z.literal("INVALID_REQUEST") });
export const internalError = z.object({ code: z.literal("INTERNAL_ERROR") });
