import { expect, spyOn, test } from "bun:test";
import { cleanupSessionsAtStartup } from "~/auth/session-store";
import { log } from "~/log";

test("authentication cleanup logs counts and never rejects startup", async () => {
  const info = spyOn(log, "info").mockImplementation(() => {});
  const error = spyOn(log, "error").mockImplementation(() => {});
  try {
    const counts = { sessions: 2, logins: 1, logouts: 3 };
    let calls = 0;
    await cleanupSessionsAtStartup({
      async cleanup() {
        calls++;
        return counts;
      },
    });
    expect(calls).toBe(1);
    expect(info.mock.calls).toEqual([["auth.cleanup_completed", counts]]);
    await cleanupSessionsAtStartup({
      async cleanup() {
        throw new Error("sensitive fixture error");
      },
    });
    expect(error.mock.calls).toEqual([["auth.cleanup_failed"]]);
  } finally {
    info.mockRestore();
    error.mockRestore();
  }
});
