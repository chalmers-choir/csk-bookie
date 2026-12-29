import { createLogger } from "@chalmers-choir/logging";
import type { PublicRuntime } from "@chalmers-choir/runtime";

/** Pass IDs and counts as fields, never credentials, guest names or email addresses. */
export let log = createLogger({ service: "csk-bookie" });

/** Bootstrap/CLI imports do not require a complete runtime configuration. */
export function initializeRuntimeLogger(runtime: PublicRuntime, env: NodeJS.ProcessEnv) {
  log = createLogger({ runtime, env });
}
