import { createServiceVerifier } from "@chalmers-choir/api";
import { fetchWithRequestId } from "@chalmers-choir/logging";
import {
  createRemoteCommands,
  type RemoteCommandAudit,
} from "@chalmers-choir/maintenance/commands";
import type { DiagnosticEnvironment } from "@chalmers-choir/maintenance/diagnostics";
import type { ApplicationRuntime, PublicRuntime } from "@chalmers-choir/runtime";
import type { EventFiles } from "~/features/event-images/storage";
import type { FeatureObservation } from "~/feature-checks";
import { log } from "~/log";
import { storageDiagnostics } from "./diagnostics";

export const storageCleanupId = "storage-cleanup";
export const storageCleanupScope = "api:csk-bookie.maintenance.storage-cleanup.run";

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
  const verify = createServiceVerifier(
    {
      issuer,
      resource: runtime.origin,
      scope: "api:csk-bookie.diagnostics.read",
    },
    { fetch },
  );
  const verifyStorageCleanup = createServiceVerifier(
    { issuer, resource: runtime.origin, scope: storageCleanupScope },
    { fetch },
  );
  const publicRuntime = {
    ...runtime.public,
    appId: runtime.appId,
    environment: runtime.environment,
  };
  const cleanup = storage?.cleanup;
  const maintenance = createRemoteCommands(
    publicRuntime,
    cleanup
      ? [
          {
            id: storageCleanupId,
            group: "Storage",
            label: "Clean expired image files",
            effect: "write",
            change:
              "Delete eligible expired pending and retired image objects, not live or unmatched objects.",
            destructive: true,
            environments: ["development", "staging", "production"],
            parameters: [],
            metricKeys: ["deleted", "failed"],
            async run() {
              const { deleted, failed } = await cleanup();
              if (![deleted, failed].every((value) => Number.isSafeInteger(value) && value >= 0))
                throw Error("Invalid cleanup counts");
              return {
                outcome: failed === 0 ? "succeeded" : deleted > 0 ? "partial" : "failed",
                values: { deleted, failed },
              };
            },
          },
        ]
      : [],
    { audit },
  );
  return {
    runtime: publicRuntime,
    verify,
    verifyStorageCleanup,
    maintenance,
    checks,
    diagnostics: storageDiagnostics(storage),
  };
}

function auditMaintenance({ requestId, ...event }: RemoteCommandAudit) {
  log.audit("maintenance.remote", { commandRequestId: requestId, ...event });
}
