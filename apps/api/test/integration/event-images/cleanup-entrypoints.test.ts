import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { storedFiles } from "@chalmers-choir/storage/files";
import { eq, inArray } from "drizzle-orm";
import { createTestDatabase } from "../../support/test-db";
import { freePort } from "../../support/free-port";
import { testImageStorage } from "../../support/image-storage";

const api = fileURLToPath(new URL("../../../", import.meta.url));

test.skipIf(process.env.TEST_IMAGE_GARAGE !== "1")(
  "the API cleans expired image files once after startup and the guarded CLI can clean more",
  async () => {
    // This verifies the actual entry points, not just the shared cleanup function.
    // The helper refuses non-loopback endpoints and non-disposable buckets.
    const objects = testImageStorage();
    const database = await createTestDatabase();
    const env = {
      PATH: process.env.PATH,
      NODE_ENV: "test",
      ENVIRONMENT: "test",
      APP_ORIGIN: "http://127.0.0.1",
      DATABASE_URL: database.url,
      PORT: await freePort(),
      EMAIL_MODE: "log",
      S3_ENDPOINT: process.env.S3_ENDPOINT,
      S3_REGION: process.env.S3_REGION,
      S3_BUCKET: process.env.S3_BUCKET,
      S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID,
      S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY,
    };
    const stored: string[] = [];
    async function seed(deleteAfter: Date | null) {
      const id = crypto.randomUUID();
      stored.push(id);
      const bytes = new Uint8Array([1, 2, 3]);
      await objects.write("files/" + id, bytes, "image/png");
      await database.db.insert(storedFiles).values({
        id,
        digest: createHash("sha256").update(bytes).digest("hex"),
        deleteAfter,
      });
      return id;
    }
    const row = async (id: string) =>
      (await database.db.select().from(storedFiles).where(eq(storedFiles.id, id)))[0];

    async function cli(args: string[]) {
      const process_ = Bun.spawn([process.execPath, "cli.ts", ...args], {
        cwd: api,
        env,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [code, output] = await Promise.all([
        process_.exited,
        new Response(process_.stdout).text(),
        new Response(process_.stderr).text(),
      ]);
      return { code, output };
    }

    try {
      // More than one shared claim batch, but the API still invokes cleanup only once.
      const due: string[] = [];
      for (let index = 0; index < 27; index++) due.push(await seed(new Date(Date.now() - 1000)));
      const remaining = () =>
        database.db
          .select({ id: storedFiles.id })
          .from(storedFiles)
          .where(inArray(storedFiles.id, due));
      const live = await seed(null);
      const retained = await seed(new Date(Date.now() + 60_000));
      const server = Bun.spawn([process.execPath, "src/main.ts"], {
        cwd: api,
        env,
        stdout: "pipe",
        stderr: "pipe",
      });
      const stdout = new Response(server.stdout).text();
      const stderr = new Response(server.stderr).text();
      try {
        for (let attempt = 0; attempt < 100 && (await remaining()).length; attempt++) {
          if (server.exitCode !== null) throw Error("API exited before cleanup");
          await Bun.sleep(50);
        }
        expect(await remaining()).toHaveLength(0);
        for (const id of due) await expect(objects.stat("files/" + id)).rejects.toThrow();
      } finally {
        server.kill("SIGTERM");
        expect(await server.exited).toBe(0);
      }
      const output = await stdout;
      await stderr;
      const started = output.indexOf('"msg":"app.started"');
      const cleanup = output.indexOf('"msg":"image.cleanup_completed"');
      expect(started).toBeGreaterThanOrEqual(0);
      expect(cleanup).toBeGreaterThan(started);
      expect(output.match(/"msg":"image.cleanup_completed"/g)).toHaveLength(1);

      const next = await seed(new Date(Date.now() - 1000));
      expect((await cli(["storage", "cleanup"])).code).toBe(2);
      expect(await row(next)).toBeDefined();
      expect(await cli(["storage", "cleanup", "--yes"])).toMatchObject({
        code: 0,
        output: expect.stringContaining("Deleted 1 expired files; 0 failed."),
      });
      expect(await row(next)).toBeUndefined();
      await expect(objects.stat("files/" + next)).rejects.toThrow();
      for (const id of [live, retained]) {
        expect(await row(id)).toBeDefined();
        expect(await objects.stat("files/" + id)).toBeDefined();
      }
    } finally {
      await Promise.allSettled(stored.map((id) => objects.delete("files/" + id)));
      await database.close();
    }
  },
  30_000,
);
