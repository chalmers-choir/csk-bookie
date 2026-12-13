import { defineConfig, devices } from "@playwright/test";

const origin = process.env.BOOKIE_E2E_ORIGIN;
if (!origin) throw new Error("Run the browser tests with bun run test:e2e");

export default defineConfig({
  testDir: "./e2e",
  forbidOnly: Boolean(process.env.CI),
  workers: 1,
  use: { baseURL: origin, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
