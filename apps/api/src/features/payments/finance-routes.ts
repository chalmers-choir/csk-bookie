import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { authorizeStaff, type ResolveStaffActor } from "~/auth/staff";
import { auditKinds } from "~/features/audit/tables";
import { bookingResponse } from "~/features/bookings/public-contracts";
import { bookingReviewReasons, ticketVoidReasons } from "~/features/bookings/tables";
import type { BookingFinance } from "./booking-finance";
import { refundMethods, refundStatuses } from "./tables";

const code = z.object({ code: z.string() });
const errors = {
  400: bookingResponse("Invalid request", code),
  401: bookingResponse("Sign in required", code),
  403: bookingResponse("Organizer required", code),
  404: bookingResponse("Unknown Booking", code),
};
const security: Record<string, string[]>[] = [{ staffBearer: [] }, { staffCookie: [] }];
const path = "/api/staff/bookings/{bookingId}";
const params = z.object({ bookingId: z.uuid() });

export const bookingFinance = z
  .object({
    bookingId: z.uuid(),
    reference: z.string(),
    currency: z.string(),
    totalMinor: z.number().int(),
    paymentMethod: z.enum(["online", "door"]).nullable(),
    paymentState: z.enum([
      "not_required",
      "due",
      "paid",
      "partially_refunded",
      "refunded",
      "charged_back",
    ]),
    refundableMinor: z.number().int().nonnegative(),
    chargedBackMinor: z.number().int().nonnegative(),
    cancelledAt: z.iso.datetime().nullable(),
    review: z
      .object({ reason: z.enum(bookingReviewReasons), openedAt: z.iso.datetime() })
      .nullable(),
    onlineRefunds: z.boolean().describe("Whether Bookie can refund this payment through Mollie"),
    tickets: z.array(
      z.object({
        number: z.number().int().positive(),
        priceClassName: z.string(),
        priceMinor: z.number().int().nonnegative(),
        admitted: z.boolean(),
        voidedAt: z.iso.datetime().nullable(),
        voidReason: z.enum(ticketVoidReasons).nullable(),
      }),
    ),
    refunds: z.array(
      z.object({
        id: z.uuid(),
        method: z.enum(refundMethods),
        amountMinor: z.number().int().positive(),
        status: z.enum(refundStatuses),
        requestedByStaffId: z.uuid().nullable(),
        createdAt: z.iso.datetime(),
      }),
    ),
    history: z.array(
      z.object({
        kind: z.enum(auditKinds),
        occurredAt: z.iso.datetime(),
        actor: z.string(),
        details: z.record(z.string(), z.unknown()),
      }),
    ),
  })
  .openapi("BookingFinance");

const cancellationInput = z
  .strictObject({
    ticketNumbers: z
      .array(z.number().int().positive())
      .min(1)
      .max(10)
      .optional()
      .describe("The Tickets to cancel. Leave out to cancel every valid Ticket."),
    refund: z
      .enum(["mollie", "manual", "none"])
      .describe(
        "`mollie` refunds the cancelled Tickets' price online. `manual` records money returned outside Bookie. `none` refunds nothing.",
      ),
  })
  .openapi("CancellationInput");

const getFinance = createRoute({
  method: "get",
  path,
  security,
  operationId: "getBookingFinance",
  request: { params },
  responses: { ...errors, 200: bookingResponse("Payment, refunds and history", bookingFinance) },
});
const cancelTickets = createRoute({
  method: "post",
  path: `${path}/cancellations`,
  security,
  operationId: "cancelBookingTickets",
  description:
    "Void Tickets that nobody has used, return their seats and discounted places, and optionally refund their price. Admitted Tickets cannot be cancelled.",
  request: {
    params,
    headers: z.object({ "idempotency-key": z.uuid() }),
    body: { required: true, content: { "application/json": { schema: cancellationInput } } },
  },
  responses: {
    ...errors,
    409: bookingResponse(
      "Not cancelled",
      z.object({
        code: z.enum([
          "IDEMPOTENCY_CONFLICT",
          "TICKET_ALREADY_VOID",
          "TICKET_ADMITTED",
          "NOTHING_TO_REFUND",
          "REFUND_UNAVAILABLE",
          "REFUND_EXCEEDS_PAYMENT",
        ]),
      }),
    ),
    200: bookingResponse("Cancelled", bookingFinance),
  },
});
const checkPayment = createRoute({
  method: "post",
  path: `${path}/payment-check`,
  security,
  operationId: "checkBookingPayment",
  description: "Read the payment from Mollie now and apply refunds and chargebacks made there.",
  request: { params },
  responses: {
    ...errors,
    500: bookingResponse("Mollie did not answer", code),
    200: bookingResponse("Checked", bookingFinance),
  },
});
const resolveReview = createRoute({
  method: "post",
  path: `${path}/review/resolve`,
  security,
  operationId: "resolveBookingReview",
  request: {
    params,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.strictObject({
            note: z
              .string()
              .trim()
              .min(1)
              .max(500)
              .describe("What was done, without guest details"),
          }),
        },
      },
    },
  },
  responses: {
    ...errors,
    409: bookingResponse("Nothing to resolve", code),
    200: bookingResponse("Resolved", bookingFinance),
  },
});

export function organizerOnly(resolve?: ResolveStaffActor) {
  return createMiddleware<{ Variables: { actorId: string } }>(async (c, next) => {
    c.header("Cache-Control", "no-store");
    const access = authorizeStaff((await resolve?.(c.req.raw.headers)) ?? null, "organizer");
    if ("status" in access) return c.json({ code: access.code }, access.status);
    if (c.req.method !== "GET" && c.req.header("Sec-Fetch-Site") === "cross-site")
      return c.json({ code: "STAFF_ACCESS_DENIED" }, 403);
    c.set("actorId", access.actor.id);
    await next();
  });
}

export function registerFinanceRoutes(
  app: OpenAPIHono,
  finance?: BookingFinance,
  resolve?: ResolveStaffActor,
) {
  if (!finance) {
    for (const route of [getFinance, cancelTickets, checkPayment, resolveReview])
      app.openAPIRegistry.registerPath(route);
    return;
  }
  const middleware = [organizerOnly(resolve)];
  const actor = (c: Context) => c.get("actorId") as string;
  app.openapi({ ...getFinance, middleware }, async (c) => {
    const summary = await finance.summary(c.req.valid("param").bookingId);
    return summary ? c.json(summary, 200) : c.json({ code: "BOOKING_NOT_FOUND" }, 404);
  });
  app.openapi({ ...cancelTickets, middleware }, async (c) => {
    const { bookingId } = c.req.valid("param");
    const result = await finance.cancel(
      bookingId,
      actor(c),
      c.req.valid("header")["idempotency-key"],
      c.req.valid("json"),
    );
    if ("code" in result) {
      if (result.code === "BOOKING_NOT_FOUND") return c.json({ code: result.code }, 404);
      if (result.code === "UNKNOWN_TICKET") return c.json({ code: result.code }, 400);
      return c.json({ code: result.code }, 409);
    }
    const summary = await finance.summary(bookingId);
    return summary ? c.json(summary, 200) : c.json({ code: "BOOKING_NOT_FOUND" }, 404);
  });
  app.openapi({ ...checkPayment, middleware }, async (c) => {
    const { bookingId } = c.req.valid("param");
    await finance.syncPayment(bookingId);
    const summary = await finance.summary(bookingId);
    return summary ? c.json(summary, 200) : c.json({ code: "BOOKING_NOT_FOUND" }, 404);
  });
  app.openapi({ ...resolveReview, middleware }, async (c) => {
    const { bookingId } = c.req.valid("param");
    const resolved = await finance.resolveReview(bookingId, actor(c), c.req.valid("json").note);
    if (resolved === null) return c.json({ code: "BOOKING_NOT_FOUND" }, 404);
    if (!resolved) return c.json({ code: "NO_OPEN_REVIEW" }, 409);
    const summary = await finance.summary(bookingId);
    return summary ? c.json(summary, 200) : c.json({ code: "BOOKING_NOT_FOUND" }, 404);
  });
}
