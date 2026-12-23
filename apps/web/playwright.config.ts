import { defineConfig, devices } from "@playwright/test";

if (!process.env.BOOKIE_E2E_ORIGINS) throw new Error("Run the browser tests with bun run test:e2e");
/** One Bookie per worker, each with its own database (apps/api/test/support/run-browser.ts). */
const origins: string[] = JSON.parse(process.env.BOOKIE_E2E_ORIGINS);

export default defineConfig({
  testDir: "./e2e",
  forbidOnly: Boolean(process.env.CI),
  fullyParallel: true,
  workers: origins.length,
  use: {
    // Playwright loads this file again in every worker, and numbers the running ones from 0.
    baseURL: origins[Number(process.env.TEST_PARALLEL_INDEX ?? 0)],
    // Filming every test for the film strip takes a third of the time. Snapshots show the page too.
    trace: { mode: "retain-on-failure", screenshots: false },
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
