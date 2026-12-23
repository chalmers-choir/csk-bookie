import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { connectDatabase } from "~/db/client";

const migrationsFolder = fileURLToPath(new URL("../../drizzle/", import.meta.url));

function testServerUrl() {
  const value = process.env.TEST_DATABASE_URL;
  if (!value) throw new Error("TEST_DATABASE_URL is required for database-backed tests");

  const url = new URL(value);
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !["127.0.0.1", "localhost"].includes(url.hostname) ||
    url.search ||
    url.hash
  ) {
    throw new Error("TEST_DATABASE_URL must name a PostgreSQL server on this machine");
  }
  return url;
}

/** Provision a uniquely named database for one suite invocation. The one in TEST_DATABASE_URL is never changed. */
export async function createTestDatabase() {
  const testUrl = testServerUrl();
  const admin = postgres(testUrl.href, { max: 1 });
  const name = `csk_bookie_test_${randomUUID().replaceAll("-", "")}`;
  const databaseUrl = new URL(testUrl);
  databaseUrl.pathname = `/${name}`;
  const connection = connectDatabase(databaseUrl.href);
  let created = false;

  async function close() {
    try {
      await connection.close();
      if (created) await admin`drop database ${admin(name)}`;
    } finally {
      await admin.end();
    }
  }

  try {
    await admin`create database ${admin(name)} template template0`;
    created = true;
    await migrate(connection.db, { migrationsFolder });
    return {
      db: connection.db,
      url: databaseUrl.href,
      connect: () => connectDatabase(databaseUrl.href),
      close,
    };
  } catch (error) {
    try {
      await close();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "Test database setup and cleanup failed");
    }
    throw error;
  }
}
