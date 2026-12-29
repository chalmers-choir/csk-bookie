import { type Command, maintenance, targetLabel } from "@chalmers-choir/maintenance";
import { SQL } from "bun";
import { applicationStorage } from "@chalmers-choir/storage";
import { connectDatabase } from "./src/db/client";
import { eventFiles } from "./src/features/event-images/storage";
import { staffSessionStore } from "./src/auth/session-store";

const { env } = process;

async function health() {
  const port = Number(env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error();
  const response = await fetch(`http://127.0.0.1:${port}/api/health`, {
    signal: AbortSignal.timeout(5000),
    redirect: "error",
  });
  if (response.status !== 200) throw new Error();
  console.log("API health endpoint returned HTTP 200.");
}

async function database() {
  const url = env.DATABASE_URL;
  if (!url) throw new Error();
  const db = new SQL(url, { max: 1, connectionTimeout: 5 });
  try {
    await db`select 1 from public.bookings, public.performances limit 0`;
    console.log(
      "public.bookings and public.performances are readable. Migration history was not checked.",
    );
  } finally {
    await db.close();
  }
}

function migrations() {
  console.log(
    "Check the migrate service logs and exit status for this release in Portainer. " +
      "Redeploy the reviewed stack to run bun run db:migrate before startup. " +
      "Keep database owner credentials in migrate only.",
  );
}

async function cleanupStorage() {
  const url = env.DATABASE_URL;
  if (!url) throw new Error("Database is not configured");
  const objects = applicationStorage("csk-bookie", env, { local: "optional" });
  if (!objects) throw new Error("Storage is not configured");
  const { db, close } = connectDatabase(url);
  try {
    const result = await eventFiles(db, objects).cleanup();
    console.log(`Deleted ${result.deleted} expired files; ${result.failed} failed.`);
    return result.failed ? 1 : 0;
  } finally {
    await close();
  }
}

async function cleanupAuth() {
  const url = env.DATABASE_URL;
  if (!url) throw new Error("Database is not configured");
  const { db, close } = connectDatabase(url);
  try {
    const { sessions, logins, logouts } = await staffSessionStore(db).cleanup();
    console.log(
      `Deleted expired records: sessions=${sessions}, login markers=${logins}, logout markers=${logouts}.`,
    );
  } finally {
    await close();
  }
}

const commands: Command[] = [
  { group: "Diagnostics", id: "health", label: "Check API health", effect: "read", run: health },
  { group: "Database", id: "db check", label: "Check table access", effect: "read", run: database },
  {
    group: "Database",
    id: "db migration-help",
    label: "Show migration instructions",
    effect: "read",
    run: migrations,
  },
  {
    group: "Storage",
    id: "storage cleanup",
    label: "Clean expired image files",
    effect: "write",
    change: "Delete expired pending and retired image objects",
    run: cleanupStorage,
  },
  {
    group: "Authentication",
    id: "auth cleanup",
    label: "Clean expired authentication records",
    effect: "write",
    change: "Delete expired sessions, login markers and logout markers",
    run: cleanupAuth,
  },
];

const target = targetLabel(
  env.APP_ORIGIN,
  ["bookie.chalmerssangkor.se"],
  "staging-bookie.chalmerssangkor.se",
);
process.exitCode = await maintenance("CSK Bookie", target, commands);
