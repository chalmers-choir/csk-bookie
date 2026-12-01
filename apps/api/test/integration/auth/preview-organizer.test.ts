import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { fileURLToPath } from "node:url";
import { issuePreviewOrganizerCode } from "~/auth/preview-organizer";
import { credentialDigest } from "~/auth/sessions";
import { previewOrganizerCodes } from "~/auth/tables";
import { createRuntime } from "~/runtime";
import { createTestDatabase } from "../../support/test-db";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let preview: ReturnType<typeof createRuntime>;
let production: ReturnType<typeof createRuntime>;

beforeAll(async () => {
  database = await createTestDatabase();
  const env = { DATABASE_URL: database.url, NODE_ENV: "production" };
  preview = createRuntime({ ...env, VERCEL_ENV: "preview" });
  production = createRuntime({
    ...env,
    VERCEL_ENV: "production",
    BOOKIE_ORIGIN: "https://bookie.example",
    BOOKIE_HUB_ISSUER: "https://hub.example/api/auth",
    BOOKIE_HUB_CLIENT_ID: "bookie",
    BOOKIE_HUB_CLIENT_SECRET: "test-secret",
  });
}, 30_000);

afterAll(async () => {
  await preview?.close();
  await production?.close();
  await database?.close();
});

function signIn(target: typeof preview, code: string) {
  return target.app.request("https://bookie.example/api/staff/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code, transport: "cookie" }),
  });
}

test("the seed prints a code that starts exactly one Organizer session, only in Preview", async () => {
  const seed = Bun.spawnSync([process.execPath, "run", "db:seed:preview"], {
    cwd: fileURLToPath(new URL("../../../../../", import.meta.url)),
    env: { ...process.env, BOOKIE_PREVIEW_DATABASE_URL: database.url },
  });
  expect(seed.exitCode).toBe(0);
  const output = seed.stdout.toString();
  const organizerCode = output.match(/^Organizer sign-in code: (ORG-[A-F0-9]{48})$/m)?.[1];
  const volunteerCode = output.match(/^Volunteer sign-in code: (\S+)$/m)?.[1];
  if (!organizerCode || !volunteerCode) throw new Error("Seed did not print both codes");

  expect((await signIn(production, organizerCode)).status).toBe(401);
  const attempts = await Promise.all([
    signIn(preview, organizerCode),
    signIn(preview, organizerCode),
  ]);
  expect(attempts.map(({ status }) => status).sort()).toEqual([200, 401]);
  expect((await signIn(preview, organizerCode)).status).toBe(401);

  const signedIn = attempts.find(({ status }) => status === 200)!;
  expect(await signedIn.json()).toEqual({ role: "organizer" });
  const setCookie = signedIn.headers.get("set-cookie") ?? "";
  expect(setCookie).toContain("Secure");
  const headers = { cookie: setCookie.split(";")[0]! };
  expect((await preview.app.request("/api/staff/events", { headers })).status).toBe(200);
  expect((await production.app.request("/api/staff/events", { headers })).status).toBe(401);

  const volunteer = await signIn(preview, volunteerCode);
  expect(volunteer.status).toBe(200);
  expect(await volunteer.json()).toEqual({ role: "door" });
});

test("an expired Preview Organizer code cannot be redeemed", async () => {
  const { code } = await database.db.transaction(issuePreviewOrganizerCode);
  await database.db
    .update(previewOrganizerCodes)
    .set({ expiresAt: new Date(0) })
    .where(eq(previewOrganizerCodes.digest, credentialDigest(code)));
  expect((await signIn(preview, code)).status).toBe(401);
});
