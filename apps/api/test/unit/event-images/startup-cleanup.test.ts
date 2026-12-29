import { expect, spyOn, test } from "bun:test";
import { cleanupImagesAtStartup } from "~/features/event-images/storage";
import { log } from "~/log";

test("startup cleanup reports only counts and never rejects when storage fails", async () => {
  const error = spyOn(log, "error").mockImplementation(() => {});
  const info = spyOn(log, "info").mockImplementation(() => {});
  try {
    await cleanupImagesAtStartup(undefined);
    expect(error.mock.calls).toHaveLength(0);
    expect(info.mock.calls).toHaveLength(0);
    let calls = 0;
    await cleanupImagesAtStartup({
      async cleanup() {
        calls++;
        return { deleted: 3, failed: 1 };
      },
    });
    expect(calls).toBe(1);
    expect(error.mock.calls).toEqual([["image.cleanup_failed", { deleted: 3, failed: 1 }]]);
    await cleanupImagesAtStartup({
      cleanup: async () => {
        throw Error("secret-detail");
      },
    });
    expect(error.mock.calls.at(-1)).toEqual(["image.cleanup_failed"]);
    await cleanupImagesAtStartup({ cleanup: async () => ({ deleted: 2, failed: 0 }) });
    expect(info.mock.calls).toEqual([["image.cleanup_completed", { deleted: 2, failed: 0 }]]);
  } finally {
    error.mockRestore();
    info.mockRestore();
  }
});
