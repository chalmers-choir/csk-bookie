import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { authSessions, consumedLogins, logoutEvents } from "@chalmers-choir/auth/db";
import { eq } from "drizzle-orm";
import { credentialDigest } from "~/auth/sessions";
import { createTestDatabase } from "../../support/test-db";
import { freePort } from "../../support/free-port";

const api = fileURLToPath(new URL("../../../", import.meta.url));

test("API startup cleans expired authentication records once even without Hub, and the confirmed CLI can clean more", async () => {
  const database = await createTestDatabase();
  const { db } = database;
  const env = {
    PATH: process.env.PATH,
    NODE_ENV: "test",
    ENVIRONMENT: "test",
    APP_ORIGIN: "http://127.0.0.1",
    DATABASE_URL: database.url,
    PORT: await freePort(),
    EMAIL_MODE: "log",
  };
  async function seed(expiresAt: Date) {
    const digest = credentialDigest(crypto.randomUUID());
    const issuedAt = new Date(Date.now() - 3600_000);
    await db.insert(authSessions).values({
      tokenDigest: digest,
      data: { actorId: crypto.randomUUID(), grantId: null },
      issuedAt,
      expiresAt,
    });
    await db.insert(consumedLogins).values({ digest, expiresAt });
    await db.insert(logoutEvents).values({
      issuer: "https://fixture.example.test",
      subject: "synthetic-subject",
      jtiDigest: digest,
      issuedAt,
      expiresAt,
    });
    return digest;
  }

  async function present(digest: string) {
    const [sessions, logins, logouts] = await Promise.all([
      db.select().from(authSessions).where(eq(authSessions.tokenDigest, digest)),
      db.select().from(consumedLogins).where(eq(consumedLogins.digest, digest)),
      db.select().from(logoutEvents).where(eq(logoutEvents.jtiDigest, digest)),
    ]);
    return sessions.length + logins.length + logouts.length;
  }

  async function cli(args: string[]) {
    const command = Bun.spawn([process.execPath, "cli.ts", ...args], {
      cwd: api,
      env,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [code, output] = await Promise.all([
      command.exited,
      new Response(command.stdout).text(),
      new Response(command.stderr).text(),
    ]);
    return { code, output };
  }

  try {
    const expired = await seed(new Date(Date.now() - 1000));
    const active = await seed(new Date(Date.now() + 60_000));
    const server = Bun.spawn([process.execPath, "src/main.ts"], {
      cwd: api,
      env,
      stdout: "pipe",
      stderr: "pipe",
    });
    const stdout = new Response(server.stdout).text();
    const stderr = new Response(server.stderr).text();
    try {
      for (let attempt = 0; attempt < 100 && (await present(expired)); attempt++) {
        if (server.exitCode !== null) throw Error("API exited before auth cleanup");
        await Bun.sleep(50);
      }
      expect(await present(expired)).toBe(0);
      expect(await present(active)).toBe(3);
    } finally {
      server.kill("SIGTERM");
      expect(await server.exited).toBe(0);
    }
    const output = await stdout;
    await stderr;
    const started = output.indexOf('"msg":"app.started"');
    const cleanup = output.indexOf('"msg":"auth.cleanup_completed"');
    expect(started).toBeGreaterThanOrEqual(0);
    expect(cleanup).toBeGreaterThan(started);
    expect(output.match(/"msg":"auth.cleanup_completed"/g)).toHaveLength(1);

    const next = await seed(new Date(Date.now() - 1000));
    expect((await cli(["auth", "cleanup"])).code).toBe(2);
    expect(await present(next)).toBe(3);
    expect(await cli(["auth", "cleanup", "--yes"])).toMatchObject({
      code: 0,
      output: expect.stringContaining(
        "Deleted expired records: sessions=1, login markers=1, logout markers=1.",
      ),
    });
    expect(await present(next)).toBe(0);
    expect(await present(active)).toBe(3);
  } finally {
    await database.close();
  }
}, 30_000);
