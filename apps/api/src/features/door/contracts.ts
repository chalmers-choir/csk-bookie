import { createRoute, type RouteConfig, z } from "@hono/zod-openapi";
import { internalError, invalidRequest } from "~/errors";
import { bookingLine } from "~/features/bookings/price";

const replayed = z
  .boolean()
  .describe("True when this repeats the stored outcome of an earlier request with the same key");

export const doorEvent = z
  .strictObject({
    id: z.uuid(),
    title: z.string(),
    venue: z.string(),
    startsAt: z.iso.datetime(),
    timeZone: z.string().openapi({ example: "Europe/Stockholm" }),
  })
  .openapi("DoorEvent");

export const doorEventStatus = z
  .strictObject({
    title: z.string(),
    startsAt: z.iso.datetime(),
    checkedInCount: z.number().int().nonnegative(),
    reservedTicketCount: z.number().int().nonnegative().optional(),
    verifiedAt: z.iso.datetime(),
  })
  .openapi("DoorEventStatus");

export const doorPayment = z
  .strictObject({
    state: z.enum(["not_required", "due", "paid"]),
    totalDueMinor: z.number().int().nonnegative(),
    amountDueMinor: z.number().int().nonnegative().describe("Zero once paid or when free"),
    currency: z.string().regex(/^[A-Z]{3}$/),
    paidAt: z.iso.datetime().nullable(),
    paidByStaffId: z.uuid().nullable(),
  })
  .openapi("DoorPayment");

export const doorCheckIn = z
  .strictObject({
    id: z.uuid(),
    checkedInAt: z.iso.datetime(),
    checkedInByStaffId: z.uuid(),
    checkedInByStaffName: z.string().optional(),
  })
  .openapi("DoorCheckIn");

export const doorCheckInRecord = z
  .strictObject({
    ...doorCheckIn.shape,
    undoneAt: z.iso.datetime().nullable(),
    undoneByStaffId: z.uuid().nullable(),
  })
  .openapi("DoorCheckInRecord");

export const doorTicket = z
  .strictObject({
    id: z.uuid().describe("Opaque Ticket ID for manual admission"),
    number: z.number().int().positive(),
    priceClassName: z.string(),
    // Inline, because OpenAPI 3.0 cannot mark a referenced schema as nullable.
    checkIn: z.strictObject(doorCheckIn.shape).nullable().describe("The active check-in"),
  })
  .openapi("DoorTicket", { description: "A Ticket with its active check-in, if any" });

export const doorBookingSummary = z
  .strictObject({
    id: z.uuid(),
    reference: z.string(),
    contactName: z.string(),
    ticketCount: z.number().int().positive(),
    checkedInCount: z.number().int().nonnegative(),
    payment: doorPayment,
  })
  .openapi("DoorBookingSummary");

export const doorBooking = z
  .strictObject({
    ...doorBookingSummary.shape,
    lines: z.array(bookingLine),
    tickets: z.array(doorTicket),
  })
  .openapi("DoorBooking");

export const doorBookingPage = z
  .strictObject({
    bookings: z.array(doorBookingSummary),
    nextOffset: z.number().int().nonnegative().nullable(),
    nextCursor: z.uuid().optional(),
  })
  .openapi("DoorBookingPage");

export const doorPaymentResult = z
  .strictObject({
    result: z.enum(["PAYMENT_RECORDED", "ALREADY_PAID"]),
    bookingId: z.uuid(),
    payment: doorPayment,
  })
  .openapi("DoorPaymentResult");

export const checkInInput = z
  .strictObject({
    scanCode: z.string().min(1).max(256).optional().describe("Opaque code from the Ticket's QR"),
    ticketId: z.uuid().optional().describe("Ticket ID from the Booking detail"),
  })
  .refine((input) => (input.scanCode === undefined) !== (input.ticketId === undefined))
  .openapi("CheckInInput", {
    description: "Exactly one of `scanCode` and `ticketId`",
    minProperties: 1,
    maxProperties: 1,
  });

export const checkInResult = z
  .strictObject({
    result: z.enum(["CHECKED_IN", "ALREADY_CHECKED_IN"]),
    replayed,
    bookingId: z.uuid(),
    checkIn: doorCheckIn,
    ticket: doorTicket,
  })
  .openapi("CheckInResult", {
    description:
      "`checkIn` is the check-in this command recorded or found active. `ticket` is the Ticket's current state.",
  });

export const undoCheckInResult = z
  .strictObject({
    result: z.enum(["UNDONE", "ALREADY_UNDONE"]),
    replayed,
    bookingId: z.uuid(),
    checkIn: doorCheckInRecord,
    ticket: doorTicket,
  })
  .openapi("UndoCheckInResult", {
    description: "`ticket` is the Ticket's current state.",
  });

const idempotencyConflict = z
  .strictObject({ code: z.literal("IDEMPOTENCY_CONFLICT") })
  .openapi("DoorIdempotencyConflict");

export const paymentRequired = z
  .strictObject({
    code: z.literal("PAYMENT_REQUIRED"),
    replayed,
    bookingId: z.uuid(),
    payment: doorPayment,
    ticket: doorTicket,
  })
  .openapi("CheckInPaymentRequired");

export const wrongEvent = z
  .strictObject({ code: z.literal("WRONG_EVENT"), replayed })
  .openapi("CheckInWrongEvent");

export const staleCheckIn = z
  .strictObject({
    code: z.literal("STALE_CHECK_IN"),
    replayed,
    ticket: doorTicket,
  })
  .openapi("UndoStaleCheckIn", {
    description: "`ticket` is the Ticket's current state with its newer active check-in.",
  });

export const ticketNotFound = z
  .strictObject({ code: z.literal("TICKET_NOT_FOUND"), replayed })
  .openapi("CheckInTicketNotFound");

export const checkInNotFound = z
  .strictObject({ code: z.literal("CHECK_IN_NOT_FOUND"), replayed })
  .openapi("UndoCheckInNotFound");

const doorEventNotFound = z
  .strictObject({ code: z.literal("EVENT_NOT_FOUND") })
  .openapi("DoorEventNotFound");

const bookingNotFound = z
  .strictObject({ code: z.literal("BOOKING_NOT_FOUND") })
  .openapi("DoorBookingNotFound");

const bookingUnavailable = z
  .discriminatedUnion("code", [doorEventNotFound, bookingNotFound])
  .openapi("DoorBookingUnavailable");

const paymentNotRequired = z
  .strictObject({
    code: z.literal("PAYMENT_NOT_REQUIRED"),
    bookingId: z.uuid(),
    payment: doorPayment,
  })
  .openapi("DoorPaymentNotRequired");

export type DoorEvent = z.infer<typeof doorEvent>;
export type DoorPayment = z.infer<typeof doorPayment>;
export type DoorTicket = z.infer<typeof doorTicket>;
export type DoorCheckIn = z.infer<typeof doorCheckIn>;
export type DoorCheckInRecord = z.infer<typeof doorCheckInRecord>;
export type DoorBookingSummary = z.infer<typeof doorBookingSummary>;
export type DoorBooking = z.infer<typeof doorBooking>;
export type CheckInInput = z.infer<typeof checkInInput>;

function jsonResponse<Schema extends z.ZodType>(description: string, schema: Schema) {
  return { description, content: { "application/json": { schema } } };
}

const staffRoute: Pick<RouteConfig, "tags" | "security"> = {
  tags: ["Door"],
  security: [{ staffBearer: [] }, { staffCookie: [] }],
};

const staffErrors = {
  400: jsonResponse("Invalid request", invalidRequest),
  401: jsonResponse(
    "No active staff session",
    z.object({ code: z.literal("STAFF_SESSION_REQUIRED") }),
  ),
  403: jsonResponse(
    "The Staff Actor has no access to this Event",
    z.object({ code: z.literal("STAFF_ACCESS_DENIED") }),
  ),
  500: jsonResponse("The request failed", internalError),
};

const eventUnavailable = jsonResponse("Event unavailable for door operations", doorEventNotFound);

function pathId(name: string) {
  return z.uuid().openapi({ param: { name, in: "path" } });
}

const eventPath = "/api/staff/events/{eventId}";
const idempotencyHeader = z.object({
  "idempotency-key": z
    .uuid()
    .describe("UUID for this staff action. A deliberate new scan or undo uses a new key."),
});

export const listDoorEventsRoute = createRoute({
  ...staffRoute,
  method: "get",
  path: "/api/staff/door/events",
  operationId: "listDoorEvents",
  description: "Published Events the Staff Actor can operate, today's and upcoming Events first.",
  responses: {
    ...staffErrors,
    200: jsonResponse("Events available for door operations", z.array(doorEvent)),
  },
});

export const getDoorEventStatusRoute = createRoute({
  ...staffRoute,
  method: "get",
  path: `${eventPath}/door-status`,
  operationId: "getDoorEventStatus",
  description:
    "Get an Event snapshot with active Check-ins and the total number of reserved Tickets.",
  request: { params: z.object({ eventId: pathId("eventId") }) },
  responses: {
    ...staffErrors,
    404: eventUnavailable,
    200: jsonResponse("Event door status", doorEventStatus),
  },
});

export const searchDoorBookingsRoute = createRoute({
  ...staffRoute,
  method: "get",
  path: `${eventPath}/bookings`,
  operationId: "searchDoorBookings",
  description:
    "List Bookings in the Event by contact name, optionally filtering by exact Booking reference or part of the contact name, ignoring case.",
  request: {
    params: z.object({ eventId: pathId("eventId") }),
    query: z.object({
      query: z.string().trim().max(100).default(""),
      limit: z.coerce.number().int().min(1).max(50).default(20),
      offset: z.coerce.number().int().min(0).max(10_000).default(0),
      after: z.uuid().optional().describe("The nextCursor from the previous page of this query."),
    }),
  },
  responses: {
    ...staffErrors,
    404: eventUnavailable,
    200: jsonResponse("Matching Bookings, exact reference first", doorBookingPage),
  },
});

export const getDoorBookingRoute = createRoute({
  ...staffRoute,
  method: "get",
  path: `${eventPath}/bookings/{bookingId}`,
  operationId: "getDoorBooking",
  request: { params: z.object({ eventId: pathId("eventId"), bookingId: pathId("bookingId") }) },
  responses: {
    ...staffErrors,
    404: jsonResponse("Event unavailable or Booking not in this Event", bookingUnavailable),
    200: jsonResponse("Booking with its Tickets", doorBooking),
  },
});

export const recordDoorPaymentRoute = createRoute({
  ...staffRoute,
  method: "put",
  path: `${eventPath}/bookings/{bookingId}/door-payment`,
  operationId: "recordDoorPayment",
  description:
    "Record the Door payment for the whole Booking. Repeating the request returns the original mark with its Staff Actor and time.",
  request: { params: z.object({ eventId: pathId("eventId"), bookingId: pathId("bookingId") }) },
  responses: {
    ...staffErrors,
    404: jsonResponse("Event unavailable or Booking not in this Event", bookingUnavailable),
    409: jsonResponse("The Booking is free and needs no payment", paymentNotRequired),
    200: jsonResponse("Payment recorded", doorPaymentResult),
  },
});

export const checkInTicketRoute = createRoute({
  ...staffRoute,
  method: "post",
  path: `${eventPath}/check-ins`,
  operationId: "checkInTicket",
  description:
    "Admit one Ticket by its QR scan code or its Ticket ID. Its Booking must be free or paid.",
  request: {
    params: z.object({ eventId: pathId("eventId") }),
    headers: idempotencyHeader,
    body: { required: true, content: { "application/json": { schema: checkInInput } } },
  },
  responses: {
    ...staffErrors,
    404: jsonResponse(
      "Event unavailable or unknown Ticket",
      z.discriminatedUnion("code", [doorEventNotFound, ticketNotFound]).openapi("CheckInNotFound"),
    ),
    409: jsonResponse(
      "Ticket not admitted",
      z
        .discriminatedUnion("code", [paymentRequired, wrongEvent, idempotencyConflict])
        .openapi("CheckInConflict"),
    ),
    200: jsonResponse("Ticket admitted or already admitted", checkInResult),
  },
});

export const undoCheckInRoute = createRoute({
  ...staffRoute,
  method: "post",
  path: `${eventPath}/check-ins/{checkInId}/undo`,
  operationId: "undoCheckIn",
  description:
    "Undo one recorded check-in. The original admission stays in the history. Only a new check-in can admit the Ticket again.",
  request: {
    params: z.object({ eventId: pathId("eventId"), checkInId: pathId("checkInId") }),
    headers: idempotencyHeader,
  },
  responses: {
    ...staffErrors,
    404: jsonResponse(
      "Event unavailable or check-in not in this Event",
      z.discriminatedUnion("code", [doorEventNotFound, checkInNotFound]).openapi("UndoNotFound"),
    ),
    409: jsonResponse(
      "Check-in not undone",
      z
        .discriminatedUnion("code", [staleCheckIn, idempotencyConflict])
        .openapi("UndoCheckInConflict"),
    ),
    200: jsonResponse("Check-in undone or already undone", undoCheckInResult),
  },
});

export const doorRoutes = [
  listDoorEventsRoute,
  getDoorEventStatusRoute,
  searchDoorBookingsRoute,
  getDoorBookingRoute,
  recordDoorPaymentRoute,
  checkInTicketRoute,
  undoCheckInRoute,
];
