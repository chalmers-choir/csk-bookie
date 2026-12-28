import { z } from "@hono/zod-openapi";
import type { ImageContentType } from "./image-file";

const percent = z.number().min(0).max(100);

export const focalPoint = z
  .strictObject({ x: percent, y: percent })
  .describe("The point to keep in view when cropping, as percentages from the top left")
  .openapi("FocalPoint");

export const eventImage = z
  .strictObject({
    url: z
      .string()
      .describe(
        "A versioned URL on Bookie: absolute for guests, a staff path in the Organizer preview. " +
          "A new image gets a new URL.",
      )
      .openapi({
        example: "https://bookie.chalmerssangkor.se/api/events/winter-concert/image/Xq3v9sKd2mPa",
      }),
    alt: z.string().describe("Empty until the Organizer writes it. Required to publish."),
    credit: z.string().nullable(),
    focalPoint,
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  })
  .describe("The Event's image. Inline in each response, so that it can be null there.");

export const optionalEventImage = eventImage.nullable();

export const eventPoster = z
  .strictObject({
    url: z
      .string()
      .describe(
        "A versioned URL on Bookie: absolute for guests, a staff path in the Organizer preview. " +
          "A new poster gets a new URL.",
      )
      .openapi({
        example: "https://bookie.chalmerssangkor.se/api/events/winter-concert/poster/Xq3v9sKd2mPa",
      }),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  })
  .describe(
    "The Event's poster, shown whole. It repeats what the Event's copy says, so it has no alt text of its own.",
  );

export const optionalEventPoster = eventPoster.nullable();

export type EventPoster = z.infer<typeof eventPoster>;
export type EventImage = z.infer<typeof eventImage>;
export type FocalPoint = z.infer<typeof focalPoint>;

/** The Event's poster metadata as stored on the Event row. */
export interface EventPosterRecord {
  contentType: ImageContentType;
  version: string;
  width: number;
  height: number;
}

/** The Event's image as stored on the Event row, with what guests need to know about it. */
export interface EventImageRecord extends EventPosterRecord {
  alt: string;
  credit: string | null;
  focalPoint: FocalPoint;
}

export function publicImagePath(slug: string, version: string) {
  return `/api/events/${slug}/image/${version}`;
}

/** The image's absolute URL on Bookie's public `origin`, for guests and other apps. */
export function publicImageUrl(origin: string, slug: string, version: string) {
  return new URL(publicImagePath(slug, version), origin).href;
}

export function organizerImagePath(eventId: string, version: string) {
  return `/api/staff/events/${eventId}/image/${version}`;
}

export function toEventImage(
  { version, alt, credit, focalPoint, width, height }: EventImageRecord,
  url: (version: string) => string,
): EventImage {
  return { url: url(version), alt, credit, focalPoint, width, height };
}

export function publicPosterUrl(origin: string, slug: string, version: string) {
  return new URL(`/api/events/${slug}/poster/${version}`, origin).href;
}

export function organizerPosterPath(eventId: string, version: string) {
  return `/api/staff/events/${eventId}/poster/${version}`;
}

export function toEventPoster(
  { version, width, height }: EventPosterRecord,
  url: (version: string) => string,
): EventPoster {
  return { url: url(version), width, height };
}

export function lacksAltText(image: EventImageRecord | null) {
  return image !== null && !image.alt.trim();
}
