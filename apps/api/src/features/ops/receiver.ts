import { createServiceVerifier } from "@chalmers-choir/api";
import { fetchWithRequestId } from "@chalmers-choir/logging";
import type { ObservedCheckResult } from "@chalmers-choir/maintenance/checks";
import type { DiagnosticEnvironment } from "@chalmers-choir/maintenance/diagnostics";
import type { ApplicationRuntime, PublicRuntime } from "@chalmers-choir/runtime";
import type { EventFiles } from "~/features/event-images/storage";
import { storageDiagnostics } from "./diagnostics";

export type OpsReceiver = {
  runtime: PublicRuntime & { appId: "csk-bookie"; environment: DiagnosticEnvironment };
  verify: ReturnType<typeof createServiceVerifier>;
  checks: () => Promise<ObservedCheckResult[]>;
  diagnostics: ReturnType<typeof storageDiagnostics>;
};

type VerifierFetch = NonNullable<Parameters<typeof createServiceVerifier>[1]>["fetch"];

export function createOpsReceiver(
  runtime: ApplicationRuntime,
  issuer: string | undefined,
  checks: OpsReceiver["checks"],
  storage?: Pick<EventFiles, "diagnostics">,
  fetch: VerifierFetch = fetchWithRequestId,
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
  return {
    runtime: { ...runtime.public, appId: runtime.appId, environment: runtime.environment },
    verify,
    checks,
    diagnostics: storageDiagnostics(storage),
  };
}
