import { createServiceVerifier } from "@chalmers-choir/api";
import { fetchWithRequestId } from "@chalmers-choir/logging";
import {
  createRemoteCommands,
  type RemoteCommand,
  type RemoteCommandAudit,
} from "@chalmers-choir/maintenance/commands";
import type { DiagnosticEnvironment } from "@chalmers-choir/maintenance/diagnostics";
import type { ApplicationRuntime, PublicRuntime } from "@chalmers-choir/runtime";
import type { EventFiles } from "~/features/event-images/storage";
import type { FeatureObservation } from "~/feature-checks";
import { log } from "~/log";
import { storageDiagnostics } from "./diagnostics";

export const opsEnvironments = ["development", "staging", "production"] as const;
export const diagnosticsScope = "api:csk-bookie.diagnostics.read";
export const storageCleanupId = "storage-cleanup";
export const storageCleanupScope = `api:csk-bookie.maintenance.${storageCleanupId}.run`;
export const cleanupMetrics = ["deleted", "failed"] as const;

type OpsStorage = Pick<EventFiles, "diagnostics"> & Partial<Pick<EventFiles, "cleanup">>;

export type OpsReceiver = {
  runtime: PublicRuntime & { appId: "csk-bookie"; environment: DiagnosticEnvironment };
  verify: ReturnType<typeof createServiceVerifier>;
  verifyStorageCleanup: ReturnType<typeof createServiceVerifier>;
  maintenance: ReturnType<typeof createRemoteCommands>;
  checks: () => Promise<FeatureObservation[]>;
  diagnostics: ReturnType<typeof storageDiagnostics>;
};

type VerifierFetch = NonNullable<Parameters<typeof createServiceVerifier>[1]>["fetch"];

export function createOpsReceiver(
  runtime: ApplicationRuntime,
  issuer: string | undefined,
  checks: OpsReceiver["checks"],
  storage?: OpsStorage,
  fetch: VerifierFetch = fetchWithRequestId,
  audit: (event: RemoteCommandAudit) => void = auditMaintenance,
): OpsReceiver | undefined {
  if (runtime.appId !== "csk-bookie" || runtime.mode !== "deployed" || !issuer) return undefined;

  // The issuer has already been validated by the Hub sign-in configuration. The receiver uses
  // the exact environment's public origin and Hub-granted scope, never a browser cookie.
  const verifier = (scope: string) =>
    createServiceVerifier({ issuer, resource: runtime.origin, scope }, { fetch });
  const publicRuntime = {
    appId: runtime.appId,
    environment: runtime.environment,
    version: runtime.version,
  };
  return {
    runtime: publicRuntime,
    verify: verifier(diagnosticsScope),
    verifyStorageCleanup: verifier(storageCleanupScope),
    maintenance: createRemoteCommands(
      publicRuntime,
      storage?.cleanup ? [storageCleanupCommand(storage.cleanup)] : [],
      { audit },
    ),
    checks,
    diagnostics: storageDiagnostics(storage),
  };
}

/** The only registered remote command; CLI and startup use the same managed-file service. */
function storageCleanupCommand(cleanup: EventFiles["cleanup"]): RemoteCommand {
  return {
    id: storageCleanupId,
    group: "Storage",
    label: "Clean expired image files",
    effect: "write",
    change:
      "Delete eligible expired pending and retired image objects, not live or unmatched objects.",
    destructive: true,
    environments: opsEnvironments,
    parameters: [],
    metricKeys: cleanupMetrics,
    async run() {
      const { deleted, failed } = await cleanup();
      if (![deleted, failed].every((value) => Number.isSafeInteger(value) && value >= 0))
        throw Error("Invalid cleanup counts");
      return {
        outcome: failed === 0 ? "succeeded" : deleted > 0 ? "partial" : "failed",
        values: { deleted, failed },
      };
    },
  };
}

function auditMaintenance({ requestId, ...event }: RemoteCommandAudit) {
  log.audit("maintenance.remote", { commandRequestId: requestId, ...event });
}
