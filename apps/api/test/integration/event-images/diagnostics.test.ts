import { expect, test } from "bun:test";
import { memoryStorage, type Inventory } from "@chalmers-choir/storage";
import { storedFiles } from "@chalmers-choir/storage/files";
import { eventFiles } from "~/features/event-images/storage";
import { storageDiagnostics } from "~/features/ops/diagnostics";
import { createTestDatabase } from "../../support/test-db";

test("direct storage diagnostics observe managed Event files without deleting or exposing objects", async () => {
  const database = await createTestDatabase();
  const { db } = database;
  const objects = memoryStorage();
  let listCalls = 0;
  const inventory: Inventory["inventory"] = async (prefix, limit, cursor) => {
    listCalls++;
    const page = await objects.list(prefix, limit, cursor);
    return {
      items: await Promise.all(
        page.keys.map(async (key) => ({
          key,
          size: (await objects.stat(key)).size,
          lastModified: "2026-12-29T00:00:00Z",
        })),
      ),
      next: page.next,
    };
  };
  const files = eventFiles(db, { ...objects, inventory });
  const bytes = Uint8Array.of(1, 2, 3);
  try {
    const live = await files.save(bytes, "image/png", async (_tx, id) => id);
    const retired = await files.save(bytes, "image/png", async (_tx, id) => id);
    await db.transaction((tx) => files.retire(tx, retired));
    const unmatched = "files/" + crypto.randomUUID();
    await objects.write(unmatched, bytes, "image/png");
    await objects.write("fixture-unmanaged", bytes, "image/png");
    const beforeRows = await db.select().from(storedFiles);
    const beforeObjects = await objects.list("");
    const diagnostics = storageDiagnostics(files);
    const counts = await diagnostics.storage();
    expect(counts).toMatchObject({
      state: "ok",
      values: {
        liveCount: 1,
        nonLiveCount: 1,
        awaitingEligibilityCount: 1,
        eligibleCount: 0,
        retryDeferredCount: 0,
      },
    });
    expect(listCalls).toBe(0);
    const scanned = await diagnostics.inventory();
    expect(scanned).toMatchObject({
      state: "ok",
      values: {
        inventoryComplete: true,
        totalCount: 4,
        totalBytes: 12,
        observedLiveCount: 1,
        observedNonLiveCount: 1,
        observedUnmatchedCount: 1,
        observedUnmanagedCount: 1,
      },
    });
    expect(listCalls).toBe(1);
    expect(JSON.stringify(scanned)).not.toContain(live);
    expect(JSON.stringify(scanned)).not.toContain(unmatched);
    expect(await db.select().from(storedFiles)).toEqual(beforeRows);
    expect(await objects.list("")).toEqual(beforeObjects);
  } finally {
    await database.close();
  }
}, 30_000);
