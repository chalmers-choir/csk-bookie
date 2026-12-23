import { log } from "./log";
import { featureReport } from "./features-report";
import { readFileSync } from "node:fs";
import { publicWebConfig } from "./features/public-pages/config";
import { createRuntime } from "./runtime";

const templatePath = process.env.WEB_HTML_FILE;
const { app, close, deliveryWorker, maintenance } = createRuntime(process.env, {
  enableTicketDelivery: true,
  web: templatePath ? publicWebConfig(process.env, readFileSync(templatePath, "utf8")) : undefined,
});
console.log(featureReport(process.env, Boolean(templatePath)));
const server = Bun.serve({
  hostname: process.env.API_HOST ?? "127.0.0.1",
  port: Number(process.env.API_PORT ?? 3000),
  fetch: app.fetch,
});

log.info("api_listening", { url: server.url.href, version: process.env.APP_VERSION ?? "dev" });
deliveryWorker?.start();
maintenance?.start();

async function shutdown() {
  await server.stop();
  await deliveryWorker?.stop();
  await maintenance?.stop();
  await close();
}

process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
