import { z } from "@hono/zod-openapi";

const percent = z.number().min(0).max(100);

export const focalPoint = z
  .strictObject({ x: percent, y: percent })
  .describe("The point to keep in view when cropping, as percentages from the top left")
  .openapi("FocalPoint");

export const eventImage = z
  .strictObject({
    url: z
      .string()
      .describe("A versioned path on Bookie's origin. A new image gets a new URL.")
      .openapi({ example: "/api/events/winter-concert/image/Xq3v9sKd2mPa" }),
    alt: z.string().describe("Empty until the Organizer writes it. Required to publish."),
    credit: z.string().nullable(),
    focalPoint,
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  })
  .describe("The Event's image. Inline in each response, so that it can be null there.");

export const optionalEventImage = eventImage.nullable();

export type EventImage = z.infer<typeof eventImage>;
export type FocalPoint = z.infer<typeof focalPoint>;

/** The Event's image as stored on the Event row. `storageKey` stays inside Bookie. */
export interface EventImageRecord {
  storageKey: string;
  version: string;
  alt: string;
  credit: string | null;
  focalPoint: FocalPoint;
  width: number;
  height: number;
}

export function publicImagePath(slug: string, version: string) {
  return `/api/events/${slug}/image/${version}`;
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

export function lacksAltText(image: EventImageRecord | null) {
  return image !== null && !image.alt.trim();
}
