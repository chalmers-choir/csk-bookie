import { SQL } from "bun";
import { createInterface } from "node:readline";

function target(origin = process.env.BOOKIE_ORIGIN) {
  const host = origin && URL.canParse(origin) ? new URL(origin).hostname : "";
  switch (host) {
    case "bookie.chalmerssangkor.se":
      return "WARNING — PRODUCTION";
    case "staging-bookie.chalmerssangkor.se":
      return "STAGING";
    case "localhost":
    case "127.0.0.1":
      return "LOCAL";
    default:
      return "WARNING — UNKNOWN target. Verify the deployment.";
  }
}

async function health() {
  const port = Number(process.env.API_PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error();
  const response = await fetch(`http://127.0.0.1:${port}/api/health`, {
    signal: AbortSignal.timeout(5000),
    redirect: "error",
  });
  if (response.status !== 200) throw new Error();
  console.log("API health endpoint returned HTTP 200.");
}

async function database() {
  const url = process.env.DATABASE_URL;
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

const commands = [
  { group: "Diagnostics", id: "health", label: "Check API health", run: health },
  { group: "Database", id: "db check", label: "Check table access", run: database },
  {
    group: "Database",
    id: "db migration-help",
    label: "Show migration instructions",
    run: migrations,
  },
];

async function execute(command: (typeof commands)[number]) {
  try {
    await command.run();
    return 0;
  } catch {
    console.error(`${command.label} failed. Check service status and configuration.`);
    return 1;
  }
}

function choices() {
  commands.forEach(({ group, label }, index) => console.log(`${index + 1}. ${group} — ${label}`));
  console.log("0. Exit");
}

async function menu() {
  const input = createInterface({ input: process.stdin, terminal: false, crlfDelay: Infinity });
  try {
    choices();
    for await (const line of input) {
      const answer = line.trim();
      if (!answer || answer === "0") break;
      const command = commands.find((_, index) => String(index + 1) === answer);
      if (command) await execute(command);
      else console.log("Choose a listed number or press Enter to exit.");
      choices();
    }
  } finally {
    input.close();
  }
}

console.log(`CSK Bookie · ${process.env.APP_VERSION ?? "dev"} · ${target()}`);
const args = process.argv.slice(2);
const action = args.join(" ");
const command = commands.find(({ id }) => id === action);
if (command) {
  process.exitCode = await execute(command);
} else if (action === "--simple" || (!args.length && process.stdin.isTTY && process.stdout.isTTY)) {
  await menu();
} else {
  console.log("bun cli.ts (interactive terminal) or bun cli.ts --simple (numbered menu)");
  for (const { id, label } of commands) console.log(`bun cli.ts ${id} — ${label}`);
  if (args.length && action !== "--help") process.exitCode = 2;
}
