import { createRoute, z } from "@hono/zod-openapi";
import { internalError, invalidRequest } from "~/errors";
import { optionalEventImage, optionalEventPoster } from "~/features/event-images/event-image";
import { bookingStates } from "./booking-state";
import { currencyCode, priceClass } from "./price-classes";
import { subchoir } from "./subchoirs";

export const eventSlugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const eventNotFound = z.object({ code: z.literal("EVENT_NOT_FOUND") });
export const performanceNotFound = z.object({ code: z.literal("PERFORMANCE_NOT_FOUND") });
export const freeEntryEvent = z
  .strictObject({ code: z.literal("FREE_ENTRY_EVENT") })
  .describe("Guests attend a Free-entry Event without a Booking, so it has no ticket features")
  .openapi("FreeEntryEvent");

const slug = z
  .string()
  .regex(eventSlugPattern)
  .openapi({ param: { name: "slug", in: "path" }, example: "winter-concert" });

export const publicEventParams = z.object({ slug });
export const performanceParams = z.object({
  performanceId: z.uuid().openapi({ param: { name: "performanceId", in: "path" } }),
});

/**
 * A venue name and street address. Left unnamed in the contract: OpenAPI 3.0 can't mark a
 * referenced schema nullable, and the Performance override is nullable.
 */
export const location = z.strictObject({
  venue: z.string().trim().min(1).openapi({ example: "Vasaaulan" }),
  address: z.string().trim().min(1).openapi({ example: "Hörsalsvägen 1, Göteborg" }),
});

export const directionsText = z.string().trim().max(2000);

/** Directions as an Organizer enters them. Blank means none, which is stored as null. */
export const directionsInput = directionsText
  .nullable()
  .optional()
  .describe(
    "How guests find the Location, as plain text. Null or blank for none. When left out, the current directions stay as long as the Location does.",
  );

export const publicPerformance = z
  .strictObject({
    id: z.uuid(),
    venue: z.string().describe("The venue of the Performance's Location"),
    address: z.string().describe("The street address of the Performance's Location"),
    directions: z.string().nullable().describe("How to find the Location, as entered"),
    startsAt: z.iso.datetime(),
    timeZone: z.string().openapi({ example: "Europe/Stockholm" }),
    bookingOpensAt: z.iso.datetime().nullable(),
    bookingClosesAt: z.iso.datetime().nullable(),
    bookingState: z.enum(bookingStates).nullable().describe("Null for a Free-entry Event"),
    started: z.boolean(),
  })
  .openapi("PublicPerformance");

export type PublicPerformance = z.infer<typeof publicPerformance>;

export const publicEvent = z
  .strictObject({
    slug: z.string(),
    title: z.string(),
    summary: z.string(),
    body: z.string().describe("Plain-text paragraphs separated by blank lines"),
    paymentNote: z.string().nullable(),
    image: optionalEventImage,
    poster: optionalEventPoster,
    freeEntry: z.boolean().describe("Guests attend without a Booking"),
    priceClasses: z.array(priceClass).describe("Empty for a Free-entry Event"),
    allowReservations: z.boolean(),
    currency: currencyCode.nullable().describe("Null for a Free-entry Event"),
    subchoirs: z
      .array(subchoir)
      .describe("Performing Subchoirs once each, in the Choir website's order"),
    mollieCheckout: z.boolean().optional(),
    performances: z.array(publicPerformance),
  })
  .openapi("PublicEvent");

export type PublicEvent = z.infer<typeof publicEvent>;

export const publicEventSummary = z
  .strictObject({
    slug: z.string(),
    title: z.string(),
    venue: z.string().describe("Venue of the next Performance, or the last one when all are past"),
    address: z.string().describe("Address of the same Performance's Location"),
    startsAt: z.iso.datetime(),
    timeZone: z.string(),
    upcomingCount: z.number().int().nonnegative(),
  })
  .openapi("PublicEventSummary");

export type PublicEventSummary = z.infer<typeof publicEventSummary>;

export const listPublicEventsRoute = createRoute({
  method: "get",
  path: "/api/events",
  operationId: "listPublicEvents",
  responses: {
    200: {
      description: "Events ordered by their next Performance, followed by past Events",
      content: { "application/json": { schema: z.array(publicEventSummary) } },
    },
    500: {
      description: "The request failed",
      content: { "application/json": { schema: internalError } },
    },
  },
});

export const getPublicEventRoute = createRoute({
  method: "get",
  path: "/api/events/{slug}",
  operationId: "getPublicEvent",
  request: { params: publicEventParams },
  responses: {
    200: {
      description: "The Event and its published Performances",
      content: { "application/json": { schema: publicEvent } },
    },
    400: {
      description: "Invalid Event slug",
      content: { "application/json": { schema: invalidRequest } },
    },
    404: {
      description: "Event unavailable",
      content: { "application/json": { schema: eventNotFound } },
    },
    500: {
      description: "The request failed",
      content: { "application/json": { schema: internalError } },
    },
  },
});
