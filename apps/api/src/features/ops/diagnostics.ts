import {
  diagnosticResult,
  diagnosticUnavailable,
  type DiagnosticResult,
} from "@chalmers-choir/maintenance/diagnostics";
import type { EventFiles } from "~/features/event-images/storage";

type StorageDiagnostics = Pick<EventFiles, "diagnostics">;

const diagnosticTimeoutMs = 10_000;
const storageCacheMs = 5_000;
const inventoryCacheMs = 60_000;

/** A slow provider keeps its single-flight slot until the underlying work actually settles. */
export function diagnosticReader(
  read: () => Promise<DiagnosticResult>,
  { ttlMs, timeoutMs = diagnosticTimeoutMs }: { ttlMs: number; timeoutMs?: number },
) {
  let pending: Promise<DiagnosticResult> | undefined;
  let cached: { result: DiagnosticResult; until: number } | undefined;
  return () => {
    if (cached && performance.now() < cached.until) return Promise.resolve(cached.result);
    if (pending) return pending;

    let timer: Timer | undefined;
    const work = Promise.resolve()
      .then(read)
      .catch(() => diagnosticUnavailable());
    const timeout = new Promise<DiagnosticResult>((resolve) => {
      timer = setTimeout(() => resolve(diagnosticUnavailable()), timeoutMs);
    });
    const result = Promise.race([work, timeout]).then((result) => {
      clearTimeout(timer);
      cached = { result, until: performance.now() + ttlMs };
      return result;
    });
    pending = result;
    // A timeout may answer the caller, but does not authorize another expensive scan.
    void Promise.allSettled([work, result]).then(() => {
      pending = undefined;
    });
    return result;
  };
}

export function storageDiagnostics(storage?: StorageDiagnostics) {
  return {
    storage: diagnosticReader(
      async () => {
        if (!storage) return diagnosticUnavailable();
        const { database } = await storage.diagnostics();
        return diagnosticResult({
          cutoffMs: Date.parse(database.cutoff),
          liveCount: database.live,
          nonLiveCount: database.nonLive,
          awaitingEligibilityCount: database.awaitingEligibility,
          eligibleCount: database.eligible,
          retryDeferredCount: database.retryDeferred,
        });
      },
      { ttlMs: storageCacheMs },
    ),
    inventory: diagnosticReader(
      async () => {
        if (!storage) return diagnosticUnavailable();
        const { inventory } = await storage.diagnostics({ scanInventory: true });
        if (inventory.status !== "complete" && inventory.status !== "partial")
          return diagnosticUnavailable();
        const complete = inventory.status === "complete";
        return diagnosticResult({
          inventoryComplete: complete,
          totalCount: complete ? inventory.total.count : null,
          totalBytes: complete ? inventory.total.bytes : null,
          observedCount: inventory.total.count,
          observedBytes: inventory.total.bytes,
          observedLiveCount: inventory.live.count,
          observedLiveBytes: inventory.live.bytes,
          observedNonLiveCount: inventory.nonLive.count,
          observedNonLiveBytes: inventory.nonLive.bytes,
          observedUnmatchedCount: inventory.unmatched.count,
          observedUnmatchedBytes: inventory.unmatched.bytes,
          observedUnmanagedCount: inventory.unmanaged.count,
          observedUnmanagedBytes: inventory.unmanaged.bytes,
        });
      },
      { ttlMs: inventoryCacheMs },
    ),
  };
}
