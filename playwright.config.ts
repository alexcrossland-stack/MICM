import { defineConfig } from "@playwright/test";

const local = process.env.MICM_PILOT_LOCAL === "1";

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: local ? "local.spec.ts" : "pilot.spec.ts",
  globalSetup: local ? undefined : "./tests/e2e/staging.ts",
  outputDir: ".local/pilot-results",
  reporter: "list",
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  use: {
    headless: local,
    serviceWorkers: "block",
    trace: "off",
    screenshot: "off",
    video: "off",
  },
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
});
