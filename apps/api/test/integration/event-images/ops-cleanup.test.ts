import { expect, test } from "bun:test";
import { applicationApi } from "@chalmers-choir/api";
import { createHash } from "node:crypto";
import { memoryStorage } from "@chalmers-choir/storage";
import { storedFiles } from "@chalmers-choir/storage/files";
import { eq } from "drizzle-orm";
import { createApp } from "~/app";
import { eventFiles } from "~/features/event-images/storage";
import { createOpsReceiver, storageCleanupScope } from "~/features/ops/receiver";
import { bearer, provider, resource, runtime } from "../../support/ops-service";
import { createTestDatabase } from "../../support/test-db";

test("remote cleanup deletes only eligible managed files and reports failed claims", async () => {
  const database = await createTestDatabase();
  const objects = memoryStorage();
  const bytes = new Uint8Array([1, 2, 3]);
  const dueDate = new Date(Date.now() - 60_000);
  const futureDate = new Date(Date.now() + 60 * 60_000);
  async function seed(deleteAfter: Date | null, retryAfter?: Date) {
    const id = crypto.randomUUID();
    await objects.write("files/" + id, bytes, "image/png");
    await database.db.insert(storedFiles).values({
      id,
      digest: createHash("sha256").update(bytes).digest("hex"),
      deleteAfter,
      retryAfter,
    });
    return id;
  }
  const row = async (id: string) =>
    (await database.db.select().from(storedFiles).where(eq(storedFiles.id, id)))[0];
  try {
    const due = await seed(dueDate);
    const failed = await seed(dueDate);
    const live = await seed(null);
    const retained = await seed(futureDate);
    const deferred = await seed(dueDate, futureDate);
    const unmatched = crypto.randomUUID();
    await objects.write("files/" + unmatched, bytes, "image/png");

    const files = eventFiles(database.db, {
      ...objects,
      async delete(key) {
        if (key === "files/" + failed) throw Error("fixture deletion unavailable");
        await objects.delete(key);
      },
    });
    const app = createApp({
      reserveBooking: async () => {
        throw Error("Unexpected booking");
      },
      ops: createOpsReceiver(
        runtime,
        applicationApi(runtime, { env: {} }),
        async () => [],
        files,
        provider,
      ),
    });
    const input = {
      requestId: crypto.randomUUID(),
      actorId: "github:1234",
      expectedVersion: runtime.version,
    };
    const url = resource + "/api/ops/maintenance/storage-cleanup";
    const send = async (authorization: string) =>
      app.request(url, {
        method: "POST",
        headers: { authorization, "content-type": "application/json" },
        body: JSON.stringify(input),
      });
    expect((await send(await bearer())).status).toBe(403);
    expect(await row(due)).toBeDefined();

    const response = await send(await bearer({ scope: storageCleanupScope }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      outcome: "partial",
      values: { deleted: 1, failed: 1 },
    });
    expect(await row(due)).toBeUndefined();
    await expect(objects.stat("files/" + due)).rejects.toMatchObject({ kind: "missing" });
    expect((await row(failed))?.retryAfter).toBeInstanceOf(Date);
    for (const id of [failed, live, retained, deferred]) {
      expect(await row(id)).toBeDefined();
      expect(await objects.stat("files/" + id)).toBeDefined();
    }
    expect(await objects.stat("files/" + unmatched)).toBeDefined();
    expect(await row(unmatched)).toBeUndefined();
  } finally {
    await database.close();
  }
}, 30_000);
