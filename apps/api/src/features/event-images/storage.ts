import { type Storage } from "@chalmers-choir/storage";
import { fileStorage } from "@chalmers-choir/storage/files";
import type { Database } from "~/db/client";
import type { ImageContentType } from "./image-file";

export interface StoredImageFile {
  bytes: Uint8Array<ArrayBuffer>;
  contentType: ImageContentType;
}

export function eventFiles(db: Database, objects: Storage) {
  return fileStorage(db, objects, { retentionDays: 90 });
}

export type EventFiles = ReturnType<typeof eventFiles>;
