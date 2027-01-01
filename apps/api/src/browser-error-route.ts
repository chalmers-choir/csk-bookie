import { browserErrorKinds, browserErrorPath } from "@chalmers-choir/logging/browser-contract";
import { createRoute, z } from "@hono/zod-openapi";

const kind = z.enum(browserErrorKinds);

// Documentation only: the shared handler owns strict validation, the streamed byte limit and rate limiting.
export const browserErrorRoute = createRoute({
  method: "post",
  path: browserErrorPath,
  operationId: "reportBrowserError",
  description:
    "Anonymous, same-origin sanitized browser exception report. No message, stack or user data.",
  request: {
    body: {
      content: {
        "application/json": {
          schema: z.union([
            z.strictObject({ kind }),
            z.strictObject({
              kind,
              asset: z.number().int().min(0).max(0xffffffff),
              line: z.number().int().min(1).max(1_000_000),
              column: z.number().int().min(1).max(100_000_000),
            }),
          ]),
        },
      },
      required: true,
    },
  },
  responses: {
    204: { description: "Accepted" },
    400: { description: "Malformed report" },
    403: { description: "Origin refused" },
    408: { description: "Request timed out" },
    413: { description: "Request too large" },
    415: { description: "Content type refused" },
    429: { description: "Rate limited" },
  },
});
