import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { createMeeting, openPanel, person, submitPrejoin, waitLive } from "./helpers";

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const SHOTS = "/home/claude/shots";

async function scan(page: Page, label: string, found: string[]) {
  const r = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  for (const v of r.violations) found.push(`[${label}] ${v.id} (${v.impact}): ${v.help} → ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
}
const setTheme = (page: Page, theme: "dark" | "light") => page.addInitScript((t) => localStorage.setItem("vc.prefs", JSON.stringify({ theme: t, name: "Hana" })), theme);

test("control: axe really runs under our CSP and catches a deliberately inaccessible element", async ({ browser }) => {
  const p = await person(browser, "Hana");
  await p.page.goto("/");
  await p.page.evaluate(() => document.body.insertAdjacentHTML("beforeend", '<img src="/x.png"><button></button><input type="text">'));
  const ids = (await new AxeBuilder({ page: p.page }).withTags(TAGS).analyze()).violations.map((v) => v.id);
  for (const expected of ["image-alt", "button-name", "label"]) expect(ids, "axe must flag " + expected).toContain(expected);
  await p.ctx.close();
});

for (const theme of ["dark", "light"] as const) {
  test(`axe WCAG 2.2 AA, ${theme} theme: every public screen`, async ({ browser }) => {
    test.setTimeout(180_000);
    const p = await person(browser, "Hana"); await setTheme(p.page, theme);
    const found: string[] = [];
    const pages = ["/", "/new", "/join", "/pricing", "/help", "/settings", "/security", "/privacy", "/terms", "/ended?reason=removed&code=abc-defg-hjk", "/j/zzz-zzzz-zzz"];
    for (const path of pages) {
      await p.page.goto(path); await p.page.waitForLoadState("networkidle");
      await expect(p.page.locator("html")).toHaveAttribute("data-theme", theme);
      await scan(p.page, `${theme} ${path}`, found);
      if (path === "/" || path === "/pricing" || path === "/new") await p.page.screenshot({ path: `${SHOTS}/${theme}${path === "/" ? "-landing" : path.replace("/", "-")}.png`, fullPage: true });
    }
    // Diagnostics after running, so its result list is scanned too.
    await p.page.goto("/help"); await p.page.getByRole("button", { name: "Run tests" }).click();
    await expect(p.page.getByRole("button", { name: "Run again" })).toBeVisible({ timeout: 60_000 });
    await scan(p.page, `${theme} /help (after diagnostics)`, found);
    await p.page.screenshot({ path: `${SHOTS}/${theme}-help-diagnostics.png`, fullPage: true });
    expect(found, "axe violations").toEqual([]);
    await p.ctx.close();
  });

  test(`axe WCAG 2.2 AA, ${theme} theme: pre-join and the live meeting with both panels open`, async ({ browser }) => {
    test.setTimeout(180_000);
    const host = await person(browser, "Hana"), guest = await person(browser, "Gabe");
    await setTheme(host.page, theme); await setTheme(guest.page, theme);
    const found: string[] = [];
    const code = await createMeeting(host.page, { waitingRoom: true });
    await host.page.getByRole("button", { name: "Start meeting" }).click();
    await host.page.getByRole("button", { name: /Start meeting/ }).waitFor();
    await host.page.waitForFunction(() => document.querySelector("video")?.videoWidth); // preview running
    await scan(host.page, `${theme} prejoin`, found);
    await host.page.screenshot({ path: `${SHOTS}/${theme}-prejoin.png` });
    await submitPrejoin(host.page, "Hana"); await waitLive(host.page);
    await guest.page.goto(`/j/${code}`); await submitPrejoin(guest.page, "Gabe");
    await expect(guest.page.getByRole("heading", { name: "Waiting for the host to let you in" })).toBeVisible();
    await scan(guest.page, `${theme} waiting`, found);
    await openPanel(host.page, "People");
    await host.page.getByRole("button", { name: "Admit Gabe" }).click({ timeout: 15_000 });
    await waitLive(guest.page);
    await openPanel(host.page, "Chat");
    await host.page.getByRole("button", { name: "People", exact: true }).click();
    await host.page.waitForFunction(() => (document.querySelector<HTMLVideoElement>('[data-remote-video="true"] video')?.getVideoPlaybackQuality().totalVideoFrames ?? 0) > 5);
    await scan(host.page, `${theme} room`, found);
    await host.page.screenshot({ path: `${SHOTS}/${theme}-room-people.png` });
    await openPanel(host.page, "Chat");
    await scan(host.page, `${theme} room+chat`, found);
    await host.page.getByRole("button", { name: "More options" }).click();
    await scan(host.page, `${theme} room+menu`, found);
    await host.page.screenshot({ path: `${SHOTS}/${theme}-room-menu.png` });
    expect(found, "axe violations").toEqual([]);
    for (const x of [host, guest]) await x.ctx.close();
  });
}
