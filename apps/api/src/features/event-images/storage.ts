import { applicationStorage, storage, type Storage } from "@chalmers-choir/storage";
import { fileStorage } from "@chalmers-choir/storage/files";
import type { Database } from "~/db/client";
import type { ImageContentType } from "./image-file";

export interface StoredImageFile {
  bytes: Uint8Array<ArrayBuffer>;
  contentType: ImageContentType;
}

// Deployed apps require their own Garage binding. Local development can omit it.
export function configuredImages(env: NodeJS.ProcessEnv) {
  if (
    env.NODE_ENV === "production" ||
    (env.ENVIRONMENT && !["development", "test"].includes(env.ENVIRONMENT)) ||
    env.S3_ENDPOINT?.startsWith("https:")
  )
    return applicationStorage("csk-bookie", env);
  const settings = [
    "S3_ENDPOINT",
    "S3_REGION",
    "S3_BUCKET",
    "S3_ACCESS_KEY_ID",
    "S3_SECRET_ACCESS_KEY",
  ];
  if (settings.every((name) => !env[name])) return undefined;
  if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(env.S3_ENDPOINT ?? ""))
    throw Error("Expected isolated Bookie storage");
  return storage(env);
}

export function eventFiles(db: Database, objects: Storage) {
  return fileStorage(db, objects, { retentionDays: 90 });
}

export type EventFiles = ReturnType<typeof eventFiles>;
