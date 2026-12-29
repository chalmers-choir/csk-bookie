import type { Storage, Inventory } from "@chalmers-choir/storage";
import { fileStorage } from "@chalmers-choir/storage/files";
import type { Database } from "~/db/client";
import { log } from "~/log";
import type { ImageContentType } from "./image-file";

export interface StoredImageFile {
  bytes: Uint8Array<ArrayBuffer>;
  contentType: ImageContentType;
}

export function eventFiles(db: Database, objects: Storage & Partial<Inventory>) {
  return fileStorage(db, objects, { retentionDays: 90 });
}

export type EventFiles = ReturnType<typeof eventFiles>;

/** One best-effort pass after the API begins listening. Never fail application startup. */
export async function cleanupImagesAtStartup(files: Pick<EventFiles, "cleanup"> | undefined) {
  if (!files) return;
  try {
    const result = await files.cleanup();
    if (result.failed) log.error("image.cleanup_failed", result);
    else log.info("image.cleanup_completed", result);
  } catch {
    log.error("image.cleanup_failed");
  }
}
