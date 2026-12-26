import { createHash } from "node:crypto";
import { storage, StorageError, type Storage } from "@chalmers-choir/storage";
import { sql } from "drizzle-orm";
import type { Database } from "~/db/client";
import { imageContentTypes, type ImageContentType } from "./image-file";
import type { ImageStorage, StoredImageFile } from "./storage";

export function configuredImages(env: NodeJS.ProcessEnv) {
  const tier = env.ENVIRONMENT;
  const prefix =
    tier === "production"
      ? ""
      : tier === "staging"
        ? "staging-"
        : tier === "development" && env.S3_ENDPOINT?.startsWith("https:")
          ? "dev-"
          : null;
  if (prefix !== null) {
    if (
      env.S3_ENDPOINT !== "https://" + prefix + "s3.chalmerssangkor.se" ||
      env.S3_BUCKET !== "csk-bookie" ||
      env.S3_REGION !== "garage"
    )
      throw Error("Unexpected Bookie storage binding");
  } else if (
    !["test", "development"].includes(tier ?? "") ||
    !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(env.S3_ENDPOINT ?? "")
  )
    throw Error("Expected isolated Bookie storage");
  return storage(env);
}
const path = (id: string) => "event-images/" + id;
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
export async function verify(objects: Storage, id: string, file: StoredImageFile) {
  const key = path(id);
  const stat = await objects.stat(key);
  if (
    stat.type !== file.contentType ||
    stat.size !== file.bytes.length ||
    digest(await objects.read(key)) !== digest(file.bytes)
  )
    throw Error("Image verification failed");
}

export function garageImages(db: Database, objects: Storage): ImageStorage {
  return {
    async put(file) {
      const id = crypto.randomUUID();
      await db.execute(
        sql`insert into image_objects values (${id},'pending',now()+interval '1 day')`,
      );
      await db.transaction(async (tx) => {
        const [intent] = await tx.execute(
          sql`select id from image_objects where id=${id} and state='pending' for update`,
        );
        if (!intent) throw Error("Expired image intent");
        await objects.write(path(id), file.bytes, file.contentType);
        await verify(objects, id, file);
      });
      return id;
    },
    async transition(tx, previous, next) {
      if (previous === next) return;
      if (next) {
        const [intent] = await tx.execute(
          sql`update image_objects set state='live', retire_at=null where id=${next} and state='pending' returning id`,
        );
        if (!intent) throw Error("Image intent no longer available");
      }
      if (previous)
        await tx.execute(
          sql`update image_objects set state='retired',retire_at=now()+interval '90 days' where id=${previous}`,
        );
    },
    async get(id) {
      try {
        const { type } = await objects.stat(path(id));
        const contentType = imageContentTypes.find((m) => m === type);
        if (!contentType) throw Error("Unexpected image type");
        return { contentType, bytes: new Uint8Array(await objects.read(path(id))) };
      } catch (error) {
        if (error instanceof StorageError && error.kind === "missing") return null;
        throw error;
      }
    },
    // The durable record handles aborted writes as well as ambiguous commits.
    async delete() {},
  };
}

const refs = sql`select image->>'storageKey' as key from events where image is not null
union select poster->>'storageKey' from events where poster is not null`;
export function imageCleanup(db: Database, objects: Storage) {
  return {
    name: "image_cleanup",
    everyMs: 600000,
    async run() {
      await db.execute(sql`update image_objects set state='retired',retire_at=now()+interval '90 days'
 where state='live' and not exists(select 1 from (${refs}) r where r.key=image_objects.id::text)`);
      let deleted = 0;
      for (let i = 0; i < 25; i++) {
        const done = await db.transaction(async (tx) => {
          const [row] = await tx.execute<{
            id: string;
          }>(sql`select id from image_objects where retire_at<=now()
 and not exists(select 1 from (${refs}) r where r.key=image_objects.id::text)
 order by retire_at limit 1 for update skip locked`);
          if (!row) return false;
          await objects.delete(path(row.id));
          await tx.execute(sql`delete from image_objects where id=${row.id}`);
          return true;
        });
        if (!done) break;
        deleted++;
      }
      const [backlog] = await db.execute<{ waiting: number }>(
        sql`select count(*)::int as waiting from image_objects where retire_at<=now()`,
      );
      return { deleted, waiting: backlog?.waiting ?? 0 };
    },
  };
}

// Only run with all writers and cleanup stopped. Source bytes remain available for rollback.
export async function copyImages(db: Database, objects: Storage, copy: boolean) {
  const rows = await db.execute<{ key: string; missing: boolean }>(
    sql`select r.key,f.id is null as missing from (${refs}) r left join image_files f on f.id::text=r.key`,
  );
  const [orphans] = await db.execute<{ count: number }>(
    sql`select count(*)::int as count from image_files f where not exists(select 1 from (${refs}) r where r.key=f.id::text)`,
  );
  const missing = rows.filter((r) => r.missing).length;
  if (missing) throw Error("Missing referenced source images: " + missing);
  for (const { key } of rows) {
    const [row] = await db.execute<{ bytes: Buffer; content_type: ImageContentType }>(
      sql`select bytes,content_type from image_files where id=${key}`,
    );
    if (!row) throw Error("Source changed");
    const file = { bytes: new Uint8Array(row.bytes), contentType: row.content_type };
    try {
      await objects.stat(path(key));
    } catch (error) {
      if (!copy || !(error instanceof StorageError && error.kind === "missing")) throw error;
      await objects.write(path(key), file.bytes, file.contentType);
    }
    await verify(objects, key, file);
    if (copy)
      await db.execute(
        sql`insert into image_objects values (${key},'live',null) on conflict(id) do update set state='live',retire_at=null`,
      );
  }
  return { verified: rows.length, orphans: orphans?.count ?? 0 };
}
