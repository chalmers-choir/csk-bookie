import { createRoute, z } from "@hono/zod-openapi";
import { internalError, invalidRequest, tooManyAttempts } from "~/errors";
import { discountCodeText, discountUnavailable } from "~/features/discounts/contracts";
import {
  freeEntryEvent,
  performanceNotFound,
  performanceParams,
} from "~/features/events/contracts";
import { currencyCode, priceClass } from "~/features/events/price-classes";
import { bookingLine, bookingTicketCount } from "./price";

const email = z.string().trim().pipe(z.email()).openapi({ format: "email" });
const quote = z.strictObject({
  currency: currencyCode,
  lines: z
    .array(bookingLine)
    .min(1)
    .max(10)
    .refine(
      (lines) =>
        bookingTicketCount(lines) <= 10 &&
        new Set(lines.map(({ classId }) => classId)).size === lines.length,
    ),
});

export const publicBookingInput = z
  .strictObject({
    name: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[^\r\n]+$/),
    email,
    payment: z.enum(["online", "door"]),
    quote,
    discountCode: discountCodeText.optional(),
    deliveryLocale: z.enum(["sv", "en"]).default("sv"),
  })
  .openapi("PublicBookingInput");

export const publicBookingConfirmation = z
  .strictObject({
    bookingReference: z.string(),
    ticketCount: z.number().int().min(1).max(10),
    currency: currencyCode,
    lines: z.array(bookingLine),
    totalDueMinor: z.number().int().nonnegative(),
    paymentState: z.enum(["not_required", "due", "paid"]),
    email: z.email(),
    event: z.strictObject({ slug: z.string(), title: z.string() }),
    performance: z.strictObject({
      id: z.uuid(),
      startsAt: z.iso.datetime(),
      timeZone: z.string(),
      venue: z.string(),
      address: z.string(),
    }),
  })
  .openapi("PublicBookingConfirmation");

export const publicBookingConflict = z
  .discriminatedUnion("code", [
    discountUnavailable,
    z
      .strictObject({ code: z.literal("IDEMPOTENCY_CONFLICT") })
      .openapi("BookingIdempotencyConflict"),
    z
      .strictObject({ code: z.literal("BOOKING_NOT_YET_OPEN"), bookingOpensAt: z.iso.datetime() })
      .openapi("BookingNotYetOpen"),
    z.strictObject({ code: z.literal("BOOKING_CLOSED") }).openapi("BookingClosed"),
    z.strictObject({ code: z.literal("SOLD_OUT") }).openapi("BookingSoldOut"),
    z
      .strictObject({ code: z.literal("INSUFFICIENT_CAPACITY") })
      .openapi("BookingInsufficientCapacity"),
    z
      .strictObject({
        code: z.literal("PRICE_CHANGED"),
        priceClasses: z.array(priceClass),
        currency: currencyCode,
        allowReservations: z.boolean(),
      })
      .openapi("BookingPriceChanged"),
    z.strictObject({ code: z.literal("PAYMENT_UNAVAILABLE") }).openapi("BookingPaymentUnavailable"),
    freeEntryEvent,
  ])
  .openapi("PublicBookingConflict");

export type PublicBookingInput = z.infer<typeof publicBookingInput>;
export type PublicBookingConfirmation = z.infer<typeof publicBookingConfirmation>;
export type PublicBookingConflict = z.infer<typeof publicBookingConflict>;

export function bookingResponse<Schema extends z.ZodType>(description: string, schema: Schema) {
  return {
    description,
    headers: {
      "Cache-Control": { required: true, schema: { type: "string" as const, enum: ["no-store"] } },
    },
    content: { "application/json": { schema } },
  };
}

export const bookingRequest = {
  params: performanceParams,
  headers: z.object({
    "idempotency-key": z.uuid().describe("UUID for the Booking attempt"),
  }),
  body: { required: true, content: { "application/json": { schema: publicBookingInput } } },
};

export const createPublicBookingRoute = createRoute({
  method: "post",
  path: "/api/performances/{performanceId}/bookings",
  operationId: "createPublicBooking",
  request: bookingRequest,
  responses: {
    201: bookingResponse("Booking confirmed", publicBookingConfirmation),
    200: bookingResponse("Original confirmation for a matching retry", publicBookingConfirmation),
    400: bookingResponse("Invalid request", invalidRequest),
    404: bookingResponse("Performance unavailable", performanceNotFound),
    409: bookingResponse("Booking rejected", publicBookingConflict),
    429: bookingResponse("Too many attempts from this client", tooManyAttempts),
    500: bookingResponse(
      "The request failed. Retry the identical request with the original key.",
      internalError,
    ),
  },
});
