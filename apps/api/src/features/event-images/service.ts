import { randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { and, eq, exists } from "drizzle-orm";
import type { Database } from "~/db/client";
import { isShownToGuests } from "~/features/events/service";
import { createWebsiteChangeNotice } from "~/features/events/website-change";
import { events, performances } from "~/features/events/tables";
import {
  type EventImageRecord,
  type EventPosterRecord,
  type FocalPoint,
  lacksAltText,
} from "./event-image";
import { inspectImage, stripMetadata } from "./image-file";
import type { ImageStorage, StoredImageFile } from "./storage";

/** The browser resizes and re-encodes before upload, so a larger file was not prepared by Bookie. */
export const maxImageBytes = 1_536 * 1024;
export const maxImageEdge = 2400;

const centre: FocalPoint = { x: 50, y: 50 };
const missingEvent = { status: 404, code: "EVENT_NOT_FOUND" } as const;
const missingImage = { status: 404, code: "EVENT_IMAGE_NOT_FOUND" } as const;
const altRequired = { status: 409, code: "EVENT_IMAGE_ALT_REQUIRED" } as const;
const unsupported = { status: 400, code: "IMAGE_UNSUPPORTED" } as const;
const tooLarge = { status: 413, code: "IMAGE_TOO_LARGE" } as const;
const changed = { changed: true } as const;

export interface ImageUpload {
  bytes: Uint8Array<ArrayBuffer>;
  alt?: string;
  credit?: string;
}

export interface ImageDescription {
  alt?: string;
  credit?: string | null;
  focalPoint?: FocalPoint;
}

/** A committed change, with the storage key of the file it replaced. */
interface FileChange {
  changed: true;
  replaced?: string;
}

function newVersion() {
  return randomBytes(9).toString("base64url");
}

function credited(credit: string | null | undefined) {
  return credit?.trim() || null;
}

/** Checks an uploaded file and removes its metadata, or says why it can't be used. */
function prepareFile(bytes: Uint8Array<ArrayBuffer>) {
  if (bytes.length > maxImageBytes) return tooLarge;
  const facts = inspectImage(bytes);
  if (!facts) return unsupported;
  const { width, height, contentType } = facts;
  if (width > maxImageEdge || height > maxImageEdge) return tooLarge;
  const stripped = stripMetadata(bytes, contentType);
  if (!stripped) return unsupported;
  const file: StoredImageFile = { bytes: stripped, contentType };
  return { file, width, height };
}

/**
 * Upload, remove and serve each Event's one image and one poster, and describe the image. Files
 * go through `storage`; the Event row keeps the description and the versioned URL.
 */
export function createEventImages(
  db: Database,
  storage: ImageStorage,
  { onWebsiteChange }: { onWebsiteChange?: () => void } = {},
) {
  const noticeWebsiteChange = createWebsiteChangeNotice(onWebsiteChange);

  /**
   * Writes the Event's next image inside a locked transaction. A published Event can't show an
   * image without alt text, so that change is refused, like Event copy. Once the change commits,
   * the Choir website hears of it if it shows the Event.
   */
  async function changeImage(
    eventId: string,
    next: (current: EventImageRecord | null) => EventImageRecord | null | typeof missingImage,
  ) {
    return noticeWebsiteChange((websiteChanged) =>
      db.transaction(async (tx) => {
        const [event] = await tx
          .select({ image: events.image, firstPublishedAt: events.firstPublishedAt })
          .from(events)
          .where(eq(events.id, eventId))
          .for("update");
        if (!event) return missingEvent;
        const image = next(event.image);
        if (image && "code" in image) return image;
        if (event.firstPublishedAt && lacksAltText(image)) return altRequired;
        await storage.transition?.(tx, event.image?.storageKey, image?.storageKey);
        await tx.update(events).set({ image }).where(eq(events.id, eventId));
        if (!isDeepStrictEqual(image, event.image) && (await isShownToGuests(tx, eventId))) {
          websiteChanged();
        }
        return { ...changed, replaced: event.image?.storageKey };
      }),
    );
  }

  /** Writes the Event's next poster, and tells the Choir website if it shows the Event. */
  async function changePoster(eventId: string, poster: EventPosterRecord | null) {
    return noticeWebsiteChange((websiteChanged) =>
      db.transaction(async (tx) => {
        const [event] = await tx
          .select({ poster: events.poster })
          .from(events)
          .where(eq(events.id, eventId))
          .for("update");
        if (!event) return missingEvent;
        await storage.transition?.(tx, event.poster?.storageKey, poster?.storageKey);
        await tx.update(events).set({ poster }).where(eq(events.id, eventId));
        if ((poster || event.poster) && (await isShownToGuests(tx, eventId))) websiteChanged();
        return { ...changed, replaced: event.poster?.storageKey };
      }),
    );
  }

  /** Stores the file, points the Event at it, and deletes whichever file is then unused. */
  async function replaceFile<
    Failure extends typeof missingEvent | typeof missingImage | typeof altRequired,
  >(
    file: StoredImageFile,
    change: (storageKey: string) => Promise<FileChange | Failure>,
  ): Promise<typeof changed | Failure> {
    const storageKey = await storage.put(file);
    let result: FileChange | Failure | undefined;
    try {
      result = await change(storageKey);
    } finally {
      if (!result || !("changed" in result)) await forgetFile(storageKey);
    }
    if ("code" in result) return result;
    await forgetFile(result.replaced);
    return changed;
  }

  async function forgetFile(key: string | undefined) {
    if (key) await storage.delete(key);
  }

  return {
    async upload(eventId: string, { bytes, alt, credit }: ImageUpload) {
      const prepared = prepareFile(bytes);
      if ("code" in prepared) return prepared;
      const { file, width, height } = prepared;
      return replaceFile(file, (storageKey) =>
        changeImage(eventId, (current) => ({
          storageKey,
          version: newVersion(),
          alt: alt?.trim() ?? current?.alt ?? "",
          credit: credit === undefined ? (current?.credit ?? null) : credited(credit),
          focalPoint: centre,
          width,
          height,
        })),
      );
    },

    async describe(eventId: string, { alt, credit, focalPoint }: ImageDescription) {
      const result = await changeImage(eventId, (current) => {
        if (!current) return missingImage;
        return {
          ...current,
          alt: alt === undefined ? current.alt : alt.trim(),
          credit: credit === undefined ? current.credit : credited(credit),
          focalPoint: focalPoint ?? current.focalPoint,
        };
      });
      return "changed" in result ? changed : result;
    },

    async remove(eventId: string) {
      const result = await changeImage(eventId, () => null);
      if (!("changed" in result)) return result;
      await forgetFile(result.replaced);
      return changed;
    },

    async uploadPoster(eventId: string, bytes: Uint8Array<ArrayBuffer>) {
      const prepared = prepareFile(bytes);
      if ("code" in prepared) return prepared;
      const { file, width, height } = prepared;
      return replaceFile<typeof missingEvent>(file, (storageKey) =>
        changePoster(eventId, { storageKey, version: newVersion(), width, height }),
      );
    },

    async removePoster(eventId: string) {
      const result = await changePoster(eventId, null);
      if (!("changed" in result)) return result;
      await forgetFile(result.replaced);
      return changed;
    },

    /** The file for an Organizer, whether or not the Event is published. */
    async readForOrganizer(kind: "image" | "poster", eventId: string, version: string) {
      const [event] = await db
        .select({ image: events[kind] })
        .from(events)
        .where(eq(events.id, eventId));
      return event?.image?.version === version ? storage.get(event.image.storageKey) : null;
    },

    /** The file for guests, only while a Performance of its Event is published. */
    async readPublished(kind: "image" | "poster", slug: string, version: string) {
      const [event] = await db
        .select({ image: events[kind] })
        .from(events)
        .where(
          and(
            eq(events.slug, slug),
            exists(
              db
                .select({ id: performances.id })
                .from(performances)
                .where(
                  and(eq(performances.eventId, events.id), eq(performances.status, "published")),
                ),
            ),
          ),
        );
      return event?.image?.version === version ? storage.get(event.image.storageKey) : null;
    },
  };
}

export type EventImages = ReturnType<typeof createEventImages>;
