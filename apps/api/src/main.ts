import { logCrashes } from "@chalmers-choir/logging";
import { reportChecks } from "@chalmers-choir/maintenance/checks";
import { log } from "./log";
import { readFileSync } from "node:fs";
import { publicWebConfig } from "./features/public-pages/config";
import { createRuntime } from "./runtime";
import { cleanupImagesAtStartup } from "./features/event-images/storage";
import { cleanupSessionsAtStartup } from "./auth/session-store";

logCrashes(log);

const { env } = process;
const templatePath = env.WEB_HTML_FILE;
const { app, close, deliveryWorker, maintenance, featureChecks, features, files, sessionStore } =
  createRuntime(env, {
    enableTicketDelivery: true,
    web: templatePath ? publicWebConfig(env, readFileSync(templatePath, "utf8")) : undefined,
  });
const server = Bun.serve({
  hostname: env.API_HOST ?? "127.0.0.1",
  port: Number(env.PORT || 3000),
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
  env.NODE_ENV === "production"
    ? reportChecks(featureChecks, (result) => log.info("feature.checked", result))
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
