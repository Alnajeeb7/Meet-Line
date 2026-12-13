import { expect, test } from "@playwright/test";
import { createMeeting, openPanel, person, startAsHost, submitPrejoin, waitLive } from "./helpers";

test("right-to-left: screens mirror and never overflow horizontally", async ({ browser }) => {
  const p = await person(browser, "Hana", { viewport: { width: 390, height: 844 } });
  for (const path of ["/", "/new", "/join", "/pricing", "/help", "/settings", "/security"]) {
    await p.page.goto(path);
    await p.page.evaluate(() => { document.documentElement.dir = "rtl"; document.documentElement.lang = "ar"; });
    const m = await p.page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth }));
    expect(m.sw, `${path} must not scroll sideways in RTL`).toBeLessThanOrEqual(m.iw);
  }
  await p.page.goto("/pricing");
  await p.page.evaluate(() => { document.documentElement.dir = "rtl"; });
  const brand = await p.page.getByRole("link", { name: "Meetline" }).boundingBox();
  const nav = await p.page.getByRole("link", { name: "Settings" }).boundingBox();
  expect(brand!.x, "in RTL the brand sits at the right and the navigation to its left").toBeGreaterThan(nav!.x);
  await p.page.screenshot({ path: "/home/claude/shots/rtl-pricing-phone.png", fullPage: true });
  await p.ctx.close();
});

test("Arabic and Hindi names and chat work end to end, and bidi tricks in names are neutralised", async ({ browser }) => {
  const host = await person(browser, "h"), guest = await person(browser, "g");
  const code = await createMeeting(host.page, { waitingRoom: false });
  await startAsHost(host.page, code, "هناء الشمري");
  await guest.page.goto(`/j/${code}`);
  await submitPrejoin(guest.page, "प्रिया\u202E शर्मा"); // includes a right-to-left override character, which must be stripped
  await waitLive(guest.page);
  await expect(host.page.getByRole("group", { name: "प्रिया शर्मा" })).toBeVisible({ timeout: 15_000 });
  await expect(guest.page.getByRole("group", { name: "هناء الشمري" })).toBeVisible();
  await openPanel(guest.page, "Chat"); await openPanel(host.page, "Chat");
  await guest.page.getByRole("textbox", { name: "Message" }).fill("مرحبا، هل تسمعني؟ Hello 123");
  await guest.page.getByRole("button", { name: "Send message" }).click();
  await expect(host.page.getByRole("log").getByText("مرحبا، هل تسمعني؟ Hello 123")).toBeVisible({ timeout: 10_000 });
  await host.page.evaluate(() => { document.documentElement.dir = "rtl"; });
  const m = await host.page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth }));
  expect(m.sw).toBeLessThanOrEqual(m.iw);
  await host.page.screenshot({ path: "/home/claude/shots/rtl-room.png" });
  // The name element opts into automatic text direction, so Arabic and Latin names each lay out correctly.
  expect(await host.page.getByRole("group", { name: "هناء الشمري (you)" }).locator("[dir=auto]").count()).toBeGreaterThan(0);
  for (const x of [host, guest]) await x.ctx.close();
});
