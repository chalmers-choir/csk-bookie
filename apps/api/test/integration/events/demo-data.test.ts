import { afterAll, beforeAll, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { events } from "~/features/events/tables";
import { createTestDatabase } from "../../support/test-db";

let database: Awaited<ReturnType<typeof createTestDatabase>>;

beforeAll(async () => {
  database = await createTestDatabase();
});
afterAll(() => database?.close());

async function seedDemo(environment: string) {
  const child = Bun.spawn(["bun", "scripts/seed-demo.ts"], {
    cwd: fileURLToPath(new URL("../../../", import.meta.url)),
    env: { PATH: process.env.PATH, ENVIRONMENT: environment, DATABASE_URL: database.url },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [output, errors, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { code, output: output + errors };
}

async function slugs() {
  const rows = await database.db.select({ slug: events.slug }).from(events);
  return rows.map(({ slug }) => slug).sort();
}

async function addEvent(slug: string) {
  await database.db
    .insert(events)
    .values({ slug, title: slug, summary: "", body: "", freeEntry: true, priceClasses: [] });
}

test.each(["production", "staging", ""])("demo data is refused in %p", async (environment) => {
  const { code, output } = await seedDemo(environment);
  expect(code).not.toBe(0);
  expect(output).toContain("ENVIRONMENT=development");
  expect(await slugs()).toEqual([]);
});

test("demo data is refused beside an event that isn't demo data", async () => {
  await addEvent("julkonsert");
  const { code, output } = await seedDemo("development");
  expect(code).not.toBe(0);
  expect(output).toContain("isn't demo data: julkonsert");
  expect(await slugs()).toEqual(["julkonsert"]);
  await database.db.delete(events);
});

test("demo data is added beside the development fixture, once", async () => {
  await addEvent("winter-concert");
  expect(await seedDemo("development")).toMatchObject({ code: 0 });
  expect(await slugs()).toEqual(["varkonsert-demo", "winter-concert"]);

  const again = await seedDemo("development");
  expect(again).toMatchObject({ code: 0 });
  expect(again.output).toContain("Skipped varkonsert-demo");
});
