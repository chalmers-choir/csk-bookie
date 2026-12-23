import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { createMiddleware } from "hono/factory";
import { internalError, invalidRequest, tooManyAttempts } from "~/errors";
import { performanceNotFound, performanceParams } from "~/features/events/contracts";
import {
  checkoutStatuses,
  molliePaymentIdPattern,
  type createOnlineCheckout,
} from "./online-checkout";
import {
  bookingRequest,
  bookingResponse,
  publicBookingConflict,
} from "~/features/bookings/public-contracts";
import { bookingLine } from "~/features/bookings/price";

const checkoutNotFound = z.object({ code: z.literal("CHECKOUT_NOT_FOUND") });
const checkoutId = z.uuid();
const noStore = createMiddleware(async (c, next) => {
  c.header("Cache-Control", "no-store");
  await next();
});

const startCheckout = createRoute({
  method: "post",
  path: "/api/performances/{performanceId}/checkout",
  operationId: "startCheckout",
  request: bookingRequest,
  responses: {
    200: bookingResponse(
      "Checkout attempt",
      z.object({
        checkoutId,
        checkoutUrl: z.url().nullable(),
      }),
    ),
    400: bookingResponse("Invalid request", invalidRequest),
    404: bookingResponse("Checkout unavailable", performanceNotFound),
    409: bookingResponse("Checkout rejected", publicBookingConflict),
    429: bookingResponse(
      "Too many attempts or unpaid holds from this client or email address",
      tooManyAttempts,
    ),
    500: bookingResponse("Retry with the original attempt key", internalError),
  },
});

const getCheckout = createRoute({
  method: "get",
  path: "/api/performances/{performanceId}/checkout/{id}",
  operationId: "getCheckout",
  request: { params: performanceParams.extend({ id: checkoutId }) },
  responses: {
    200: bookingResponse(
      "Checkout status",
      z.object({
        status: z.enum(checkoutStatuses),
        bookingReference: z.string().nullable(),
        payment: z
          .object({
            currency: z.string(),
            lines: z.array(bookingLine),
            totalDueMinor: z.number().int().nonnegative(),
          })
          .optional(),
      }),
    ),
    400: bookingResponse("Invalid request", invalidRequest),
    404: bookingResponse("Checkout unavailable", checkoutNotFound),
    500: bookingResponse("The request failed", internalError),
  },
});

export function registerOnlineCheckoutRoutes(
  app: OpenAPIHono,
  checkout: ReturnType<typeof createOnlineCheckout> | undefined,
) {
  app.openapi({ ...startCheckout, middleware: [noStore] }, async (c) => {
    const { performanceId } = c.req.valid("param");
    const result = await checkout?.start(
      performanceId,
      c.req.valid("header")["idempotency-key"],
      c.req.valid("json"),
    );
    if (!result || result.status === 404) return c.json({ code: "PERFORMANCE_NOT_FOUND" }, 404);
    if (result.status === 409) return c.json(result.conflict, 409);
    if (result.status === 429) return c.json({ code: "TOO_MANY_ATTEMPTS" as const }, 429);
    return c.json({ checkoutId: result.checkoutId, checkoutUrl: result.checkoutUrl }, 200);
  });

  app.openapi({ ...getCheckout, middleware: [noStore] }, async (c) => {
    const { performanceId, id } = c.req.valid("param");
    const result = await checkout?.status(performanceId, id);
    return result ? c.json(result, 200) : c.json({ code: "CHECKOUT_NOT_FOUND" }, 404);
  });

  app.post("/api/mollie/webhook/:id", async (c) => {
    if (!checkout) return c.body(null, 404);
    const id = checkoutId.safeParse(c.req.param("id"));
    if (!id.success) return c.body(null, 400);
    const body = await c.req.parseBody();
    const paymentId = body.id;
    if (typeof paymentId !== "string" || !molliePaymentIdPattern.test(paymentId)) {
      return c.body(null, 400);
    }
    await checkout.receive(id.data, paymentId);
    return c.body(null, 200);
  });
}
