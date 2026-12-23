import { readEnv } from "./env";
import { log } from "./log";
import { featureReport } from "./features-report";
import { readFileSync } from "node:fs";
import { publicWebConfig } from "./features/public-pages/config";
import { createRuntime } from "./runtime";

const env = readEnv(process.env);
const templatePath = env.WEB_HTML_FILE;
const { app, close, deliveryWorker, maintenance } = createRuntime(env, {
  enableTicketDelivery: true,
  web: templatePath ? publicWebConfig(env, readFileSync(templatePath, "utf8")) : undefined,
});
const features = featureReport(env, Boolean(templatePath));
const server = Bun.serve({
  hostname: env.API_HOST ?? "127.0.0.1",
  port: Number(env.PORT || 3000),
  fetch: app.fetch,
});

log.info("api_listening", { url: server.url.href, features });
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
