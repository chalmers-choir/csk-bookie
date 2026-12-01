import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { connectDatabase } from "~/db/client";

const controlDatabase = "csk_bookie_test_control";
const adminRole = "csk_bookie_test_admin";
const migrationsFolder = fileURLToPath(new URL("../../drizzle/", import.meta.url));

function testServerUrl() {
  const value = process.env.TEST_DATABASE_URL;
  if (!value) throw new Error("TEST_DATABASE_URL is required for database-backed tests");

  const url = new URL(value);
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !["127.0.0.1", "localhost"].includes(url.hostname) ||
    !url.port ||
    url.username !== adminRole ||
    !url.password ||
    url.pathname !== `/${controlDatabase}` ||
    url.search ||
    url.hash
  ) {
    throw new Error(`Use the dedicated loopback test server with ${adminRole}/${controlDatabase}`);
  }
  return url;
}

/** Provision a uniquely named database on the dedicated test server for one suite invocation. */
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
    const [identity] = await admin<{ role: string; database: string }[]>`
      select current_user as role, current_database() as database
    `;
    if (identity?.role !== adminRole || identity.database !== controlDatabase) {
      throw new Error("Connected to an unexpected test database or role");
    }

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
