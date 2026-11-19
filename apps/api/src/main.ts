import { createApp } from "./app";
import { connectDatabase } from "./db/client";
import { findPublishedEvent } from "./features/events/service";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");

const { db, close } = connectDatabase(databaseUrl);
const app = createApp({ getPublishedEvent: (slug) => findPublishedEvent(db, slug) });
const server = Bun.serve({
  hostname: process.env.API_HOST ?? "127.0.0.1",
  port: Number(process.env.API_PORT ?? 3000),
  fetch: app.fetch,
});

console.log(`API listening on ${server.url}`);

async function shutdown() {
  await server.stop();
  await close();
}

process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
