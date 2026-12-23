import { type Command, maintenance, targetLabel } from "@chalmers-choir/maintenance";
import { SQL } from "bun";
import { readEnv } from "./src/env";

const env = readEnv(process.env);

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
];

const target = targetLabel(
  env.APP_ORIGIN,
  ["bookie.chalmerssangkor.se"],
  "staging-bookie.chalmerssangkor.se",
);
process.exitCode = await maintenance("CSK Bookie", target, commands);
