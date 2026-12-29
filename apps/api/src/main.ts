import { logCrashes } from "@chalmers-choir/logging";
import { reportChecks } from "@chalmers-choir/maintenance/checks";
import { log } from "./log";
import { readFileSync } from "node:fs";
import { createRuntime } from "./runtime";
import { cleanupImagesAtStartup } from "./features/event-images/storage";
import { cleanupSessionsAtStartup } from "./auth/session-store";

// Forward to the runtime logger after startup, but retain bootstrap logging for invalid config.
logCrashes({ fatal: (...args) => log.fatal(...args) });

const { env } = process;
const templatePath = env.WEB_HTML_FILE;
const {
  app,
  settings,
  close,
  deliveryWorker,
  maintenance,
  featureCheckRunner,
  features,
  files,
  sessionStore,
} = createRuntime(env, {
  enableTicketDelivery: true,
  initializeLogging: true,
  webTemplate: templatePath ? readFileSync(templatePath, "utf8") : undefined,
});
const server = Bun.serve({
  hostname: env.API_HOST ?? "127.0.0.1",
  port: settings.port ?? 3000,
  fetch: app.fetch,
});

log.info("app.started", { url: server.url.href, features });
deliveryWorker?.start();
maintenance?.start();
const startupCleanup = Promise.all([
  cleanupImagesAtStartup(files),
  cleanupSessionsAtStartup(sessionStore),
]);
// Deployed stacks only: the health page in Grafana reads these.
const stopChecks =
  settings.mode === "deployed"
    ? reportChecks(featureCheckRunner, (result) => log.info("feature.checked", result))
    : undefined;

async function shutdown(signal: string) {
  log.info("app.stopping", { signal });
  stopChecks?.();
  await server.stop();
  await deliveryWorker?.stop();
  await maintenance?.stop();
  await startupCleanup;
  await close();
}

process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));
