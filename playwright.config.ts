import { defineConfig } from "@playwright/test";

// Real Chromium with a fake camera and microphone. The stack must already be running (see scripts/test-stack.sh).
export default defineConfig({
  testDir: "test/e2e",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: process.env.APP_ORIGIN ?? "http://localhost:3000",
    trace: "retain-on-failure",
    launchOptions: {
      args: [
        "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
        "--autoplay-policy=no-user-gesture-required", "--no-sandbox",
        "--auto-select-desktop-capture-source=Entire screen",
      ],
    },
  },
});
