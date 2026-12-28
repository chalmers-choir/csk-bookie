import { StorageError } from "@chalmers-choir/storage";
import { randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { and, eq, exists } from "drizzle-orm";
import type { Database, Transaction } from "~/db/client";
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
import type { EventFiles, StoredImageFile } from "./storage";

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

type ImageFailure = typeof missingEvent | typeof missingImage | typeof altRequired;

class AttachmentRefused extends Error {}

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
 * are managed in Garage; the Event row keeps the description, media type and versioned URL.
 */
export function createEventImages(
  db: Database,
  files: EventFiles,
  { onWebsiteChange }: { onWebsiteChange?: () => void } = {},
) {
  const noticeWebsiteChange = createWebsiteChangeNotice(onWebsiteChange);

  async function changeImage(
    tx: Transaction,
    eventId: string,
    next: (current: EventImageRecord | null) => EventImageRecord | null | typeof missingImage,
    websiteChanged: () => void,
    fileId?: string | null,
  ) {
    const [event] = await tx
      .select({
        image: events.image,
        fileId: events.imageFileId,
        firstPublishedAt: events.firstPublishedAt,
      })
      .from(events)
      .where(eq(events.id, eventId))
      .for("update");
    if (!event) return missingEvent;
    const image = next(event.image);
    if (image && "code" in image) return image;
    if (event.firstPublishedAt && lacksAltText(image)) return altRequired;
    const nextFileId = fileId === undefined ? event.fileId : fileId;
    await tx.update(events).set({ image, imageFileId: nextFileId }).where(eq(events.id, eventId));
    if (event.fileId && event.fileId !== nextFileId) await files.retire(tx, event.fileId);
    if (!isDeepStrictEqual(image, event.image) && (await isShownToGuests(tx, eventId))) {
      websiteChanged();
    }
    return changed;
  }

  async function changePoster(
    tx: Transaction,
    eventId: string,
    poster: EventPosterRecord | null,
    fileId: string | null,
    websiteChanged: () => void,
  ) {
    const [event] = await tx
      .select({ poster: events.poster, fileId: events.posterFileId })
      .from(events)
      .where(eq(events.id, eventId))
      .for("update");
    if (!event) return missingEvent;
    await tx.update(events).set({ poster, posterFileId: fileId }).where(eq(events.id, eventId));
    if (event.fileId && event.fileId !== fileId) await files.retire(tx, event.fileId);
    if ((poster || event.poster) && (await isShownToGuests(tx, eventId))) websiteChanged();
    return changed;
  }

  async function saveFile<Failure extends ImageFailure>(
    file: StoredImageFile,
    attach: (tx: Transaction, fileId: string) => Promise<typeof changed | Failure>,
  ): Promise<typeof changed | Failure> {
    let refusal: Failure | undefined;
    try {
      return await files.save(file.bytes, file.contentType, async (tx, fileId) => {
        const result = await attach(tx, fileId);
        if ("code" in result) {
          // The shared transaction must roll back, leaving the candidate eligible for cleanup.
          refusal = result;
          throw new AttachmentRefused(result.code);
        }
        return result;
      });
    } catch (error) {
      if (error instanceof AttachmentRefused && refusal) return refusal;
      throw error;
    }
  }

  async function readFile(
    image: EventPosterRecord | null,
    fileId: string | null,
    version: string,
  ): Promise<StoredImageFile | null> {
    if (!image || !fileId || image.version !== version) return null;
    try {
      return { bytes: new Uint8Array(await files.read(fileId)), contentType: image.contentType };
    } catch (error) {
      if (error instanceof StorageError && error.kind === "missing") return null;
      throw error;
    }
  }

  return {
    async upload(eventId: string, { bytes, alt, credit }: ImageUpload) {
      const prepared = prepareFile(bytes);
      if ("code" in prepared) return prepared;
      const { file, width, height } = prepared;
      return noticeWebsiteChange((websiteChanged) =>
        saveFile(file, (tx, fileId) =>
          changeImage(
            tx,
            eventId,
            (current) => ({
              contentType: file.contentType,
              version: newVersion(),
              alt: alt?.trim() ?? current?.alt ?? "",
              credit: credit === undefined ? (current?.credit ?? null) : credited(credit),
              focalPoint: centre,
              width,
              height,
            }),
            websiteChanged,
            fileId,
          ),
        ),
      );
    },

    async describe(eventId: string, { alt, credit, focalPoint }: ImageDescription) {
      return noticeWebsiteChange((websiteChanged) =>
        db.transaction((tx) =>
          changeImage(
            tx,
            eventId,
            (current) => {
              if (!current) return missingImage;
              return {
                ...current,
                alt: alt === undefined ? current.alt : alt.trim(),
                credit: credit === undefined ? current.credit : credited(credit),
                focalPoint: focalPoint ?? current.focalPoint,
              };
            },
            websiteChanged,
          ),
        ),
      );
    },

    async remove(eventId: string) {
      return noticeWebsiteChange((websiteChanged) =>
        db.transaction((tx) => changeImage(tx, eventId, () => null, websiteChanged, null)),
      );
    },

    async uploadPoster(eventId: string, bytes: Uint8Array<ArrayBuffer>) {
      const prepared = prepareFile(bytes);
      if ("code" in prepared) return prepared;
      const { file, width, height } = prepared;
      return noticeWebsiteChange((websiteChanged) =>
        saveFile(file, (tx, fileId) =>
          changePoster(
            tx,
            eventId,
            { contentType: file.contentType, version: newVersion(), width, height },
            fileId,
            websiteChanged,
          ),
        ),
      );
    },

    async removePoster(eventId: string) {
      return noticeWebsiteChange((websiteChanged) =>
        db.transaction((tx) => changePoster(tx, eventId, null, null, websiteChanged)),
      );
    },

    /** The file for an Organizer, whether or not the Event is published. */
    async readForOrganizer(kind: "image" | "poster", eventId: string, version: string) {
      const [event] = await db
        .select({
          image: events[kind],
          fileId: kind === "image" ? events.imageFileId : events.posterFileId,
        })
        .from(events)
        .where(eq(events.id, eventId));
      return event ? readFile(event.image, event.fileId, version) : null;
    },

    /** The file for guests, only while a Performance of its Event is published. */
    async readPublished(kind: "image" | "poster", slug: string, version: string) {
      const [event] = await db
        .select({
          image: events[kind],
          fileId: kind === "image" ? events.imageFileId : events.posterFileId,
        })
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
      return event ? readFile(event.image, event.fileId, version) : null;
    },
  };
}

export type EventImages = ReturnType<typeof createEventImages>;
