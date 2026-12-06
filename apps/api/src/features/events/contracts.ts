import { createRoute, z } from "@hono/zod-openapi";
import { internalError, invalidRequest } from "~/errors";
import { eventBookingStates } from "./booking-state";
import { priceClass } from "./price-classes";

export const eventSlugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const eventNotFound = z.object({ code: z.literal("EVENT_NOT_FOUND") });

const slug = z
  .string()
  .regex(eventSlugPattern)
  .openapi({ param: { name: "slug", in: "path" }, example: "winter-concert" });

export const publicEventParams = z.object({ slug });

export const publicEvent = z.strictObject({
  slug: z.string(),
  title: z.string(),
  description: z.string(),
  venue: z.string(),
  startsAt: z.iso.datetime(),
  timeZone: z.string().openapi({ example: "Europe/Stockholm" }),
  bookingOpensAt: z.iso.datetime().nullable(),
  bookingClosesAt: z.iso.datetime().nullable(),
  bookingState: z.enum(eventBookingStates),
  mollieTestCheckout: z.boolean().optional(),
  priceClasses: z.array(priceClass),
  allowReservations: z.boolean(),
  currency: z.string().regex(/^[A-Z]{3}$/),
});

export type PublicEvent = z.infer<typeof publicEvent>;

export const publicEventSummary = publicEvent.pick({
  slug: true,
  title: true,
  venue: true,
  startsAt: true,
  timeZone: true,
});

export type PublicEventSummary = z.infer<typeof publicEventSummary>;

export const listPublicEventsRoute = createRoute({
  method: "get",
  path: "/api/events",
  operationId: "listPublicEvents",
  responses: {
    200: {
      description: "Published performances, with upcoming performances first",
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
      description: "Published performance",
      content: { "application/json": { schema: publicEvent } },
    },
    400: {
      description: "Invalid event slug",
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

export const publicConcert = z
  .object({
    slug: z.string(),
    title: z.string(),
    description: z.string(),
    performances: z.array(publicEvent.extend({ started: z.boolean() })),
  })
  .openapi("PublicConcert");

export const listPublicConcertsRoute = createRoute({
  method: "get",
  path: "/api/concerts",
  operationId: "listPublicConcerts",
  responses: {
    200: {
      description: "Concerts ordered by their next Performance, followed by past concerts",
      content: {
        "application/json": {
          schema: z.array(
            publicEventSummary.extend({
              upcomingCount: z.number().int().nonnegative(),
            }),
          ),
        },
      },
    },
  },
});

export const getPublicConcertRoute = createRoute({
  method: "get",
  path: "/api/concerts/{slug}",
  operationId: "getPublicConcert",
  request: { params: publicEventParams },
  responses: {
    200: {
      description: "Public concert and published Performances",
      content: { "application/json": { schema: publicConcert } },
    },
    400: {
      description: "Invalid concert slug",
      content: { "application/json": { schema: invalidRequest } },
    },
    404: {
      description: "Concert unavailable",
      content: { "application/json": { schema: eventNotFound } },
    },
  },
});
