import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { createTestDatabase } from "../test/support/test-db";
import { insertEvent } from "../test/support/fixtures";
import { createPostgresImageStorage } from "../src/features/event-images/storage";
import {
  configuredImages,
  copyImages,
  garageImages,
  imageCleanup,
} from "../src/features/event-images/garage";
if (!/^fixture-[a-f0-9]{16}$/.test(process.env.S3_BUCKET ?? ""))
  throw Error("Requires disposable Garage");
const objects = configuredImages({ ...process.env, ENVIRONMENT: "test" });
const { db, close } = await createTestDatabase();
try {
  await insertEvent(db, { slug: "test", title: "Test", venue: "Hall" });
  const file = { bytes: new Uint8Array([1, 2, 3]), contentType: "image/png" as const };
  const id = await createPostgresImageStorage(db).put(file);
  await db.execute(sql`update events set poster=jsonb_build_object('storageKey',${id}::text)`);
  for (const copy of [true, true, false])
    assert.equal((await copyImages(db, objects, copy)).verified, 1);
  const provider = garageImages(db, objects);
  assert.deepEqual(await provider.get(id), file);
  const pending = await provider.put(file);
  await assert.rejects(
    db.transaction(async (tx) => {
      await provider.transition!(tx, id, pending);
      throw Error("rollback");
    }),
  );
  await db.execute(sql`update image_objects set retire_at=now()`);
  const failed = imageCleanup(db, {
    ...objects,
    async delete() {
      throw Error("offline");
    },
  });
  await assert.rejects(failed.run());
  assert.equal((await imageCleanup(db, objects).run()).deleted, 1);
  assert.deepEqual(await provider.get(id), file);
  assert.equal(await provider.get(pending), null);
  await objects.write("event-images/" + id, new Uint8Array([2, 2, 2]), file.contentType);
  await assert.rejects(copyImages(db, objects, true), /verification failed/);
  assert.deepEqual((await provider.get(id))?.bytes, new Uint8Array([2, 2, 2]));
} finally {
  await close();
}
