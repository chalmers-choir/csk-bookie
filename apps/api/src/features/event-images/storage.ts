import { eq } from "drizzle-orm";
import { bytea, snakeCase, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { Transaction, Database } from "~/db/client";
import type { ImageContentType } from "./image-file";

export interface StoredImageFile {
  bytes: Uint8Array<ArrayBuffer>;
  contentType: ImageContentType;
}

/**
 * Where Event image files live. Only this module knows the storage behind it, so moving to Blob
 * storage replaces this file. Keys are internal and never leave Bookie.
 */
export interface ImageStorage {
  transition?(tx: Transaction, previous?: string, next?: string): Promise<void>;
  put(file: StoredImageFile): Promise<string>;
  get(key: string): Promise<StoredImageFile | null>;
  delete(key: string): Promise<void>;
}

/** Image files kept in Postgres until Bookie moves them to Blob storage. */
export const imageFiles = snakeCase.table("image_files", {
  id: uuid().defaultRandom().primaryKey(),
  contentType: text().$type<ImageContentType>().notNull(),
  bytes: bytea().notNull(),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

export function createPostgresImageStorage(db: Database): ImageStorage {
  return {
    async put({ bytes, contentType }) {
      const [row] = await db
        .insert(imageFiles)
        .values({ bytes: Buffer.from(bytes), contentType })
        .returning({ id: imageFiles.id });
      if (!row) throw new Error("Storing the image did not return a row");
      return row.id;
    },
    async get(key) {
      const [row] = await db
        .select({ bytes: imageFiles.bytes, contentType: imageFiles.contentType })
        .from(imageFiles)
        .where(eq(imageFiles.id, key));
      return row ? { bytes: new Uint8Array(row.bytes), contentType: row.contentType } : null;
    },
    async delete(key) {
      await db.delete(imageFiles).where(eq(imageFiles.id, key));
    },
  };
}

export const imageObjects = snakeCase.table("image_objects", {
  id: uuid().primaryKey(),
  state: text().notNull(),
  retireAt: timestamp({ withTimezone: true }),
});
