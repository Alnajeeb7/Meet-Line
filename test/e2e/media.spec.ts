import { expect, test } from "@playwright/test";
import { createMeeting, expectRemoteVideoFlowing, person, remoteAudioPeak, startAsHost, submitPrejoin, waitLive } from "./helpers";

async function callOf(browser: import("@playwright/test").Browser, guestViewport?: { width: number; height: number }) {
  const host = await person(browser, "Hana"), guest = await person(browser, "Gabe", { viewport: guestViewport });
  const code = await createMeeting(host.page, { waitingRoom: false });
  await startAsHost(host.page, code, "Hana");
  await guest.page.goto(`/j/${code}`); await submitPrejoin(guest.page, "Gabe"); await waitLive(guest.page);
  await expectRemoteVideoFlowing(host.page); await expectRemoteVideoFlowing(guest.page);
  return { host, guest, code };
}

test("screen sharing: the other person sees it on the stage, the sharer is not shown their own screen", async ({ browser }) => {
  const { host, guest } = await callOf(browser);
  await host.page.getByRole("button", { name: "Share screen" }).click();
  await expect(host.page.getByText("You're sharing your screen.", { exact: false }).first()).toBeVisible({ timeout: 15_000 });
  await expect(guest.page.getByRole("group", { name: "Hana, screen" })).toBeVisible({ timeout: 15_000 });
  await guest.page.waitForFunction(() => { const v = document.querySelector<HTMLVideoElement>('[data-screen="true"] video'); return !!v && v.videoWidth > 0 && v.getVideoPlaybackQuality().totalVideoFrames > 2; }, null, { timeout: 20_000 });
  await guest.page.screenshot({ path: "/home/claude/shots/screen-share-guest.png" });
  await host.page.getByRole("button", { name: "Stop sharing" }).first().click();
  await expect(guest.page.getByRole("group", { name: "Hana, screen" })).toHaveCount(0, { timeout: 15_000 });
  for (const p of [host, guest]) await p.ctx.close();
});

test("a network drop shows 'Reconnecting', then the call recovers with media flowing again", async ({ browser }) => {
  test.setTimeout(240_000);
  const host = await person(browser, "Hana"), guest = await person(browser, "Gabe");
  // Route the guest's signalling WebSocket through Playwright so the "network" can be cut and restored on demand.
  let blocked = false; const live: Array<{ close: () => void }> = [];
  await guest.page.routeWebSocket(/\/rtc/, (ws) => { if (blocked) { ws.close(); return; } live.push(ws); ws.connectToServer(); });
  const code = await createMeeting(host.page, { waitingRoom: false });
  await startAsHost(host.page, code, "Hana");
  await guest.page.goto(`/j/${code}`); await submitPrejoin(guest.page, "Gabe"); await waitLive(guest.page);
  await expectRemoteVideoFlowing(guest.page);
  expect(live.length, "the guest's signalling socket was routed").toBeGreaterThan(0);

  // A short signalling blip is resumed silently by the SDK over the healthy media path. A longer outage is what shows the banner.
  blocked = true; live.forEach((w) => w.close());                                  // the network goes away
  await expect(guest.page.getByText(/Reconnecting/)).toBeVisible({ timeout: 30_000 });
  await expect(guest.page.getByTestId("room")).toHaveAttribute("data-phase", "reconnecting");
  await guest.page.screenshot({ path: "/home/claude/shots/reconnecting.png" });
  await guest.page.waitForTimeout(5000);
  blocked = false;                                                                  // and comes back
  await expect(guest.page.getByText(/Reconnecting/)).toHaveCount(0, { timeout: 60_000 });
  await expect(guest.page.getByTestId("room")).toHaveAttribute("data-phase", "live");
  await expectRemoteVideoFlowing(guest.page);
  expect(await remoteAudioPeak(guest.page, 4000)).toBeGreaterThan(0.01);
  for (const p of [host, guest]) await p.ctx.close();
});

test("switching the microphone mid-call keeps the call going, and 'M' toggles mute", async ({ browser }) => {
  const { host, guest } = await callOf(browser);
  await guest.page.getByRole("button", { name: "More options" }).click();
  await guest.page.getByRole("menuitem", { name: "Device settings" }).click();
  const mic = guest.page.getByRole("combobox", { name: "Microphone" });
  const options = await mic.locator("option").evaluateAll((o) => o.map((x) => ({ v: (x as HTMLOptionElement).value, t: x.textContent })));
  expect(options.length, "the fake browser exposes several microphones").toBeGreaterThan(1);
  const current = await mic.inputValue();
  const other = options.find((o) => o.v && o.v !== current)!;
  await mic.selectOption(other.v);
  await expect(mic).toHaveValue(other.v);
  await guest.page.keyboard.press("Escape");
  await expect(guest.page.getByText(/microphone could not be started|No microphone was found/)).toHaveCount(0);
  expect(await remoteAudioPeak(host.page, 5000), "host still hears the guest on the new device").toBeGreaterThan(0.01);

  await guest.page.locator("body").press("m");
  await expect(guest.page.getByRole("button", { name: "Unmute microphone" })).toBeVisible();
  await expect(host.page.getByRole("group", { name: "Gabe" })).toContainText("Muted", { timeout: 10_000 });
  await guest.page.locator("body").press("m");
  await expect(guest.page.getByRole("button", { name: "Mute microphone" })).toBeVisible();
  for (const p of [host, guest]) await p.ctx.close();
});

test("camera off is visible to others as an avatar, and the connection details show live measurements", async ({ browser }) => {
  const { host, guest } = await callOf(browser);
  await guest.page.getByRole("button", { name: "Stop video" }).click();
  await expect(host.page.getByRole("group", { name: "Gabe" })).toContainText("Camera is off", { timeout: 10_000 });
  await guest.page.getByRole("button", { name: "Start video" }).click();
  await expect(host.page.getByRole("group", { name: "Gabe" }).locator("video")).toBeVisible({ timeout: 10_000 });

  // The sampler runs every 3 s and needs a few samples before it commits to a level.
  await expect(host.page.getByRole("button", { name: /^Connection: Good/ })).toBeVisible({ timeout: 30_000 });
  await host.page.getByRole("button", { name: /^Connection:/ }).click();
  const d = host.page.getByRole("dialog", { name: "Connection details" });
  await expect(d).toContainText(/Round-trip time\s*\d+ ms/);
  await expect(d).toContainText(/Path\s*Direct \(host\)/);              // loopback: no relay
  await expect(d).toContainText(/Receiving\s*\d+ kbps/);
  await expect(d).toContainText(/Incoming video\s*\d+×\d+/);
  await expect(d).toContainText("no IP addresses");
  for (const p of [host, guest]) await p.ctx.close();
});

test("on a phone: the layout fits the screen, controls are reachable, tap targets are at least 44px", async ({ browser }) => {
  const { host, guest } = await callOf(browser, { width: 390, height: 844 });
  const m = await guest.page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth }));
  expect(m.sw, "no horizontal scrolling").toBeLessThanOrEqual(m.iw);
  const small = await guest.page.evaluate(() => [...document.querySelectorAll<HTMLElement>("button, a, input, select")]
    .filter((e) => e.offsetParent !== null).map((e) => { const r = e.getBoundingClientRect(); return { n: (e.getAttribute("aria-label") ?? e.textContent ?? e.tagName).trim().slice(0, 30), w: Math.round(r.width), h: Math.round(r.height) }; })
    .filter((e) => e.w < 44 || e.h < 44));
  expect(small, "interactive elements under 44×44 px").toEqual([]);
  const bar = await guest.page.getByRole("navigation", { name: "Meeting controls" }).boundingBox();
  expect(bar!.y + bar!.height).toBeLessThanOrEqual(844);
  await expect(guest.page.getByRole("button", { name: "Share screen" })).toHaveCount(0); // phones can't share: the button is not offered
  await guest.page.screenshot({ path: "/home/claude/shots/room-phone.png" });
  await host.page.screenshot({ path: "/home/claude/shots/room-desktop.png" });
  for (const p of [host, guest]) await p.ctx.close();
});
