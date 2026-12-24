import { createRoute, z } from "@hono/zod-openapi";
import { internalError } from "~/errors";
import { focalPoint, optionalEventPoster } from "~/features/event-images/event-image";
import { directionsText, location } from "~/features/events/contracts";
import { currencyCode } from "~/features/events/price-classes";
import { subchoir } from "~/features/events/subchoirs";

const minorAmount = z.number().int().nonnegative();

/** Bookie's Location and its directions, named for the feed, where it is never null. */
export const websiteLocation = location
  .extend({
    directions: directionsText
      .nullable()
      .describe("How to find the Location, as plain text. Null when there is nothing to add."),
  })
  .openapi("WebsiteLocation");

export const websitePrice = z
  .strictObject({
    name: z.string().openapi({ example: "Ordinarie" }),
    onlinePriceMinor: minorAmount,
    doorPriceMinor: minorAmount.nullable(),
  })
  .describe("A publicly selectable Price class. Code-only Price classes are never listed.")
  .openapi("WebsitePrice");

export const websitePerformance = z
  .strictObject({
    startsAt: z.iso.datetime(),
    timeZone: z.string().openapi({ example: "Europe/Stockholm" }),
    location: websiteLocation.describe("The Event's Location, or the Performance's override"),
  })
  .openapi("WebsitePerformance");

export const websiteConcert = z
  .strictObject({
    slug: z.string().openapi({ example: "julkonsert-2026" }),
    title: z.string(),
    summary: z.string(),
    body: z.string().describe("Plain-text paragraphs separated by blank lines"),
    paymentNote: z.string().nullable(),
    image: z
      .strictObject({
        url: z
          .url()
          .describe("Absolute, versioned URL on Bookie. A new image gets a new URL.")
          .openapi({
            example:
              "https://bookie.chalmerssangkor.se/api/events/julkonsert-2026/image/Xq3v9sKd2mPa",
          }),
        alt: z.string(),
        credit: z.string().nullable(),
        focalPoint,
        width: z.number().int().positive(),
        height: z.number().int().positive(),
      })
      .nullable(),
    poster: optionalEventPoster,
    subchoirs: z
      .array(subchoir)
      .describe("Performing Subchoirs once each, in the Choir website's order"),
    freeEntry: z.boolean().describe("Guests attend without a Booking"),
    currency: currencyCode.nullable().describe("Null for a Free-entry Event"),
    prices: z.array(websitePrice).describe("Empty for a Free-entry Event"),
    bookingUrl: z
      .url()
      .nullable()
      .describe("The Event's page on Bookie. Null for a Free-entry Event.")
      .openapi({ example: "https://bookie.chalmerssangkor.se/events/julkonsert-2026" }),
    performances: z
      .array(websitePerformance)
      .describe("Published Performances in start order, past ones included"),
  })
  .openapi("WebsiteConcert");

export type WebsiteConcert = z.infer<typeof websiteConcert>;

export const websiteCacheControl = "public, s-maxage=60, stale-while-revalidate=86400";

export const listWebsiteConcertsRoute = createRoute({
  method: "get",
  path: "/api/website/concerts",
  operationId: "listWebsiteConcerts",
  description:
    "The Choir website's concerts: every Event with a published Performance, past ones included. " +
    "There is no live availability.",
  responses: {
    200: {
      description: "Events in order of their first published Performance",
      headers: z.object({ "Cache-Control": z.string().openapi({ example: websiteCacheControl }) }),
      content: { "application/json": { schema: z.array(websiteConcert) } },
    },
    500: {
      description: "The request failed",
      content: { "application/json": { schema: internalError } },
    },
  },
});
