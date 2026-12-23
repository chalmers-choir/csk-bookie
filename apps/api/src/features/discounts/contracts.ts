import { createRoute, z } from "@hono/zod-openapi";
import { internalError, invalidRequest, tooManyAttempts } from "~/errors";
import {
  eventNotFound,
  freeEntryEvent,
  performanceNotFound,
  performanceParams,
} from "~/features/events/contracts";
import { priceClass } from "~/features/events/price-classes";

export const discountCodeText = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{1,64}$/)
  .toUpperCase();
const ticketLimit = z.number().int().min(1).max(2_147_483_647).nullable();
const count = z.number().int().nonnegative();
const note = z.string().trim().max(1000).nullable();
const deadline = z
  .string()
  .regex(/^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
  .nullable();
const dateTime = z.iso.datetime();

export const discountPriceClassInput = z
  .strictObject({
    name: z.string().trim().min(1).max(80),
    priceMinor: z.number().int().min(0).max(2_147_483_647),
  })
  .openapi("DiscountPriceClassInput");

// Extending a named strict schema emits allOf with mutually exclusive
// additionalProperties rules. A single object decodes consistently on iOS.
const discountPriceClass = z
  .strictObject({ ...discountPriceClassInput.shape, id: z.uuid() })
  .openapi("DiscountPriceClass");

const codeSettings = z.strictObject({ note, ticketLimit, expiresAtLocal: deadline });
export const discountCodeInput = codeSettings
  .extend({
    code: discountCodeText,
    priceClassId: z.uuid(),
  })
  .openapi("DiscountCodeInput");

export const discountCodePatch = codeSettings
  .partial()
  .extend({
    disabled: z
      .boolean()
      .optional()
      .openapi({ description: "Set to true to disable the code or false to enable it." }),
  })
  .refine((patch) => Object.keys(patch).length > 0)
  .openapi("DiscountCodePatch");

const discountPerformance = z.strictObject({
  performanceId: z.uuid(),
  startsAt: dateTime,
  timeZone: z.string(),
  venue: z.string(),
  address: z.string(),
  confirmed: count,
  held: count,
  bookings: z.array(z.strictObject({ id: z.uuid(), reference: z.string(), quantity: count })),
});

const discountCode = z
  .strictObject({
    id: z.uuid(),
    code: z.string(),
    priceClassId: z.uuid(),
    note,
    ticketLimit,
    expiresAtLocal: deadline,
    state: z.enum(["active", "expired", "disabled"]),
    confirmed: count,
    held: count,
    remaining: count.nullable(),
    performances: z.array(discountPerformance),
  })
  .openapi("OrganizerDiscountCode");

const discountSettings = z
  .strictObject({
    currency: z.string(),
    priceClasses: z.array(discountPriceClass),
    codes: z.array(discountCode),
  })
  .openapi("OrganizerDiscounts");

export const publicDiscount = z
  .strictObject({
    priceClass,
    remaining: count.nullable(),
  })
  .openapi("PublicDiscount");

export const discountUnavailable = z
  .strictObject({
    code: z.literal("DISCOUNT_UNAVAILABLE"),
    remaining: count,
  })
  .openapi("DiscountUnavailable");

const staffParams = z.object({ eventId: z.uuid() });
const codeParams = staffParams.extend({ codeId: z.uuid() });
const priceClassParams = staffParams.extend({ priceClassId: z.uuid() });
const discountNotFound = z.strictObject({ code: z.literal("DISCOUNT_NOT_FOUND") });
const discountConflict = z.strictObject({
  code: z.enum(["DISCOUNT_CODE_IN_USE", "DISCOUNT_LIMIT_BELOW_USED"]),
});
const unauthorized = z.strictObject({ code: z.literal("STAFF_SESSION_REQUIRED") });
const forbidden = z.strictObject({ code: z.literal("STAFF_ACCESS_DENIED") });

function response<S extends z.ZodType>(description: string, schema: S) {
  return { description, content: { "application/json": { schema } } };
}

function body<S extends z.ZodType>(schema: S) {
  return { required: true, content: { "application/json": { schema } } };
}

const errors = {
  400: response("Invalid request or Stockholm deadline", invalidRequest),
  401: response("Sign in required", unauthorized),
  403: response("Organizer access required", forbidden),
  404: response("Event or discount not found", z.union([eventNotFound, discountNotFound])),
  500: response("Request failed", internalError),
};

const path = "/api/staff/events/{eventId}/discounts";
export const listDiscountsRoute = createRoute({
  method: "get",
  path,
  operationId: "listOrganizerDiscounts",
  request: { params: staffParams },
  responses: {
    200: response("Event discount settings and usage", discountSettings),
    409: response("A Free-entry Event has no Discount codes", freeEntryEvent),
    ...errors,
  },
});

export const createDiscountPriceClassRoute = createRoute({
  method: "post",
  path: `${path}/price-classes`,
  operationId: "createDiscountPriceClass",
  request: { params: staffParams, body: body(discountPriceClassInput) },
  responses: {
    201: response("Price class created", discountPriceClass),
    409: response("A Free-entry Event has no Discount codes", freeEntryEvent),
    ...errors,
  },
});

export const updateDiscountPriceClassRoute = createRoute({
  method: "patch",
  path: `${path}/price-classes/{priceClassId}`,
  operationId: "updateDiscountPriceClass",
  request: { params: priceClassParams, body: body(discountPriceClassInput) },
  responses: {
    200: response("Price class updated", discountPriceClass),
    409: response(
      "A code already uses this Price class or the Event is free entry",
      z.strictObject({
        code: z.enum(["DISCOUNT_PRICE_CLASS_IN_USE", "FREE_ENTRY_EVENT"]),
      }),
    ),
    ...errors,
  },
});

export const createDiscountCodeRoute = createRoute({
  method: "post",
  path: `${path}/codes`,
  operationId: "createDiscountCode",
  request: { params: staffParams, body: body(discountCodeInput) },
  responses: {
    201: response("Discount code created", z.strictObject({ id: z.uuid() })),
    409: response(
      "Code is already used for this Event, or the Event is free entry",
      z.union([discountConflict, freeEntryEvent]),
    ),
    ...errors,
  },
});

export const updateDiscountCodeRoute = createRoute({
  method: "patch",
  path: `${path}/codes/{codeId}`,
  operationId: "updateDiscountCode",
  request: { params: codeParams, body: body(discountCodePatch) },
  responses: {
    200: response("Discount code updated", z.strictObject({ id: z.uuid() })),
    409: response(
      "Limit is below confirmed and held usage or the Event is free entry",
      z.union([discountConflict, freeEntryEvent]),
    ),
    ...errors,
  },
});

export const lookUpDiscountRoute = createRoute({
  method: "post",
  path: "/api/performances/{performanceId}/discount",
  operationId: "lookUpDiscount",
  request: { params: performanceParams, body: body(z.strictObject({ code: discountCodeText })) },
  responses: {
    200: response("Price class unlocked by code", publicDiscount),
    400: response("Invalid code format", invalidRequest),
    404: response("Performance not found", performanceNotFound),
    409: response(
      "Code unavailable for this Performance, or the Event is free entry",
      z.union([discountUnavailable, freeEntryEvent]),
    ),
    429: response("Too many failed codes from this client", tooManyAttempts),
    500: response("Request failed", internalError),
  },
});
