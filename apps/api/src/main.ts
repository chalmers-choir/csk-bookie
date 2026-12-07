import { readFileSync } from "node:fs";
import { publicWebConfig } from "./features/public-pages/config";
import { createRuntime } from "./runtime";

const templatePath = process.env.WEB_HTML_FILE;
const { app, close, deliveryWorker } = createRuntime(process.env, {
  enableTicketDelivery: true,
  web: templatePath ? publicWebConfig(process.env, readFileSync(templatePath, "utf8")) : undefined,
});
const server = Bun.serve({
  hostname: process.env.API_HOST ?? "127.0.0.1",
  port: Number(process.env.API_PORT ?? 3000),
  fetch: app.fetch,
});

console.log(`API listening on ${server.url}`);
if (deliveryWorker) {
  deliveryWorker.start();
} else {
  console.warn("SMTP_SERVER is not set. Ticket deliveries stay queued until mail is configured.");
}

async function shutdown() {
  await server.stop();
  await deliveryWorker?.stop();
  await close();
}

process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
