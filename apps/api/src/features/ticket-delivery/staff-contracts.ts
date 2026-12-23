import { createRoute, type RouteConfig, z } from "@hono/zod-openapi";
import { internalError, invalidRequest } from "~/errors";
import {
  recipientCorrectionReasons,
  ticketDeliveryErrorCategories,
  ticketDeliveryKinds,
  ticketDeliveryStatuses,
} from "./tables";

const deliveryStatus = z.enum(ticketDeliveryStatuses).openapi({
  description:
    "`queued` waits for a send or a retry. `accepted` means the mail service acknowledged the message, which does not prove it reached the inbox. `needs_attention` means a definitive failure or an exhausted retry budget.",
});

const ticketDelivery = z
  .strictObject({
    id: z.uuid(),
    kind: z.enum(ticketDeliveryKinds),
    status: deliveryStatus,
    requestedAt: z.iso.datetime(),
    requestedByStaffId: z.uuid().nullable().describe("Organizer who requested a resend"),
    attempts: z.number().int().nonnegative(),
    lastAttemptAt: z.iso.datetime().nullable(),
    nextAttemptAt: z.iso.datetime().nullable().describe("Next scheduled attempt while queued"),
    acceptedAt: z.iso.datetime().nullable(),
    errorCategory: z
      .enum(ticketDeliveryErrorCategories)
      .nullable()
      .describe("Sanitized category of the latest failed attempt"),
  })
  .openapi("TicketDelivery");

export const ticketDeliverySummary = z
  .strictObject({
    bookingId: z.uuid(),
    bookingReference: z.string(),
    recipientEmail: z.email().describe("Saved Booking contact address. Resends use it unchanged."),
    deliveryLocale: z.enum(["sv", "en"]),
    status: deliveryStatus.describe("Status of the most recent delivery"),
    deliveries: z.array(ticketDelivery).describe("Newest first"),
  })
  .openapi("TicketDeliverySummary");

export type TicketDeliverySummary = z.infer<typeof ticketDeliverySummary>;

const bookingNotFound = z
  .object({ code: z.literal("BOOKING_NOT_FOUND") })
  .openapi("BookingNotFound");

const staffRoute: Pick<RouteConfig, "tags" | "security"> = {
  tags: ["Ticket delivery"],
  security: [{ staffBearer: [] }, { staffCookie: [] }],
};

function jsonResponse<Schema extends z.ZodType>(description: string, schema: Schema) {
  return { description, content: { "application/json": { schema } } };
}

const errors = {
  400: jsonResponse("Invalid request", invalidRequest),
  401: jsonResponse(
    "No active staff session",
    z.object({ code: z.literal("STAFF_SESSION_REQUIRED") }),
  ),
  403: jsonResponse(
    "Organizer role required",
    z.object({ code: z.literal("STAFF_ACCESS_DENIED") }),
  ),
  404: jsonResponse("Booking not found", bookingNotFound),
  500: jsonResponse("The request failed", internalError),
};

const request = {
  params: z.object({
    bookingId: z.uuid().openapi({ param: { name: "bookingId", in: "path" } }),
  }),
};

const path = "/api/staff/bookings/{bookingId}/ticket-delivery";

export const getTicketDeliveryRoute = createRoute({
  ...staffRoute,
  method: "get",
  path,
  operationId: "getTicketDelivery",
  request,
  responses: { ...errors, 200: jsonResponse("Ticket delivery status", ticketDeliverySummary) },
});

export const resendTicketsRoute = createRoute({
  ...staffRoute,
  method: "post",
  path: `${path}/resend`,
  operationId: "resendTickets",
  description:
    "Queue the original Tickets in the saved language to the saved address. While any delivery for the Booking is queued, the request queues nothing new and returns the current status.",
  request,
  responses: {
    ...errors,
    409: jsonResponse("Every Ticket is void", z.object({ code: z.literal("BOOKING_CANCELLED") })),
    202: jsonResponse("Resend queued", ticketDeliverySummary),
    200: jsonResponse("A delivery is already queued", ticketDeliverySummary),
  },
});

export const correctRecipientRoute = createRoute({
  ...staffRoute,
  method: "post",
  path: `${path}/recipient`,
  operationId: "correctTicketRecipient",
  description:
    "Correct a mistyped email address and send the Tickets to it. Check the guest's identity first, for example by the Booking reference and the name on it. A changed address gives every valid Ticket a new QR code, so the Tickets in earlier emails stop working. Sending the saved address again keeps the codes.",
  request: {
    ...request,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z
            .strictObject({
              email: z.email().max(254),
              reason: z
                .enum(recipientCorrectionReasons)
                .describe(
                  "Why the address changes, kept in the audit trail. `mistyped`: the guest entered it wrong. `not_receiving`: the guest cannot get email there. `new_recipient`: someone else should get the Tickets.",
                ),
            })
            .openapi("TicketRecipientInput"),
        },
      },
    },
  },
  responses: {
    ...errors,
    409: jsonResponse("Every Ticket is void", z.object({ code: z.literal("BOOKING_CANCELLED") })),
    202: jsonResponse("Address saved and Tickets queued", ticketDeliverySummary),
  },
});
