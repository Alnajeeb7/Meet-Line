import { devices, expect, test } from "@playwright/test";
import { createMeeting, person, startAsHost } from "./helpers";

const APP_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 7 Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0.0.0 Mobile Safari/537.36 MeetlineAndroid/1.0.0";

test("inside the Android app Settings offers 'Change server address'; in a normal browser it does not", async ({ browser }) => {
  const app = await browser.newContext({ ...devices["Pixel 7"], userAgent: APP_UA, extraHTTPHeaders: { "x-test-ip": "10.60.0.1" } });
  const page = await app.newPage();
  await page.goto("/settings");
  const link = page.getByRole("link", { name: "Change server address" });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute("href", "meetline-app://change-server");
  const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth }));
  expect(m.sw).toBeLessThanOrEqual(m.iw);
  await app.close();

  const normal = await person(browser, "Hana");
  await normal.page.goto("/settings");
  await expect(normal.page.getByRole("heading", { name: "Devices" })).toBeVisible();
  await expect(normal.page.getByRole("link", { name: "Change server address" })).toHaveCount(0);
  await normal.ctx.close();
});

test("a phone-sized, touch, Android-WebView-like client can host a meeting", async ({ browser }) => {
  const ctx = await browser.newContext({ ...devices["Pixel 7"], userAgent: APP_UA, permissions: ["camera", "microphone"], extraHTTPHeaders: { "x-test-ip": "10.60.0.2" } });
  const page = await ctx.newPage();
  const code = await createMeeting(page, { waitingRoom: false });
  await startAsHost(page, code, "Hana");
  await expect(page.getByRole("button", { name: "Share screen" })).toHaveCount(0); // WebView cannot capture the screen, so the button is not offered
  const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth }));
  expect(m.sw, "no horizontal scrolling at Pixel 7 width").toBeLessThanOrEqual(m.iw);
  await ctx.close();
});
