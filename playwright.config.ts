import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e", fullyParallel: false, workers: 1, timeout: 60_000,
  expect: { timeout: 10_000 }, retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: "http://127.0.0.1:3100", trace: "retain-on-failure", screenshot: "only-on-failure",
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {},
  },
  projects: [
    { name: "api", testMatch: /api\.spec\.ts/ },
    { name: "desktop", testMatch: /browser\.spec\.ts/, use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", testMatch: /browser\.spec\.ts/, use: { ...devices["Pixel 7"] } },
  ],
  webServer: { command: "node scripts/start-e2e.mjs", url: "http://127.0.0.1:3100", reuseExistingServer: false, timeout: 60_000 },
});
