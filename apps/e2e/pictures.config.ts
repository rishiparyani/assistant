// Makes the how-to pictures (decision "How-to pictures"): the robot browser opens made-up pages
// in the group's page app, rings the thing to tap and keeps a picture of each in
// apps/web/public/tips, which ships with the site. Run it after the look of the page app
// changes: `pnpm --filter @assistant/e2e pictures` with the site running (README).
import { defineConfig } from "@playwright/test";

const BASE = process.env.BASE ?? "http://localhost:8787";
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE))
  throw new Error("Pictures are made only against localhost");

export default defineConfig({
  testDir: "pictures",
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: "list",
  use: {
    baseURL: BASE,
    viewport: { width: 390, height: 640 },
    deviceScaleFactor: 2,
    actionTimeout: 15_000,
    ...(process.env.PW_CHROMIUM ? { launchOptions: { executablePath: process.env.PW_CHROMIUM } } : {}),
  },
});
