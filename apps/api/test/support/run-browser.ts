import { fileURLToPath } from "node:url";
import { createApp } from "../../src/app";
import { findPublishedEvent } from "../../src/features/events/service";
import { browserEvent, insertEvent } from "./fixtures";
import { createTestDatabase } from "./test-db";

const database = await createTestDatabase();

try {
  await insertEvent(database.db, { ...browserEvent, status: "published" });
  const app = createApp({ getPublishedEvent: (slug) => findPublishedEvent(database.db, slug) });
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: app.fetch });

  try {
    const runner = Bun.spawn(["bun", "run", "playwright", "test", ...process.argv.slice(2)], {
      cwd: fileURLToPath(new URL("../../../web/", import.meta.url)),
      env: { ...process.env, VITE_API_PROXY_TARGET: server.url.origin },
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
    });
    const interrupt = () => runner.kill("SIGINT");
    const terminate = () => runner.kill("SIGTERM");
    process.once("SIGINT", interrupt);
    process.once("SIGTERM", terminate);
    try {
      process.exitCode = await runner.exited;
    } finally {
      process.off("SIGINT", interrupt);
      process.off("SIGTERM", terminate);
    }
  } finally {
    await server.stop(true);
  }
} finally {
  await database.close();
}
