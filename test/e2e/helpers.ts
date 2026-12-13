import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import pg from "pg";

let n = 0;
/** Each simulated person gets their own browser context (cookies, storage) and their own client IP via the trusted header. */
export async function person(browser: Browser, name: string, opts: { viewport?: { width: number; height: number } } = {}) {
  const ctx: BrowserContext = await browser.newContext({
    permissions: ["camera", "microphone"], viewport: opts.viewport ?? { width: 1280, height: 800 },
    extraHTTPHeaders: { "x-test-ip": `10.50.${Math.floor(++n / 250)}.${n % 250}` },
  });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  return { name, ctx, page, errors };
}
export type Person = Awaited<ReturnType<typeof person>>;

export async function createMeeting(p: Page, o: { mode?: "group" | "one_to_one"; password?: string; waitingRoom?: boolean; e2ee?: boolean } = {}) {
  await p.goto("/new");
  if (o.mode === "one_to_one") await p.getByLabel(/One-to-one/).check();
  if (o.password) await p.getByLabel("Password (optional)").fill(o.password);
  const wr = p.getByRole("switch", { name: /Waiting room/ });
  if (o.waitingRoom === false && (await wr.isChecked())) await wr.setChecked(false, { force: true });
  if (o.e2ee) await p.getByRole("switch", { name: /End-to-end encryption/ }).setChecked(true, { force: true });
  await p.getByRole("button", { name: "Create meeting" }).click();
  const code = (await p.getByTestId("meeting-code").textContent())!.trim();
  expect(code).toMatch(/^[a-z]{3}-[a-z]{4}-[a-z]{3}$/);
  return code;
}

/** Fills the pre-join screen and presses the button. */
export async function submitPrejoin(p: Page, name: string, o: { password?: string; camera?: boolean; mic?: boolean } = {}) {
  await p.getByLabel("Your name").fill(name);
  if (o.password) await p.getByLabel("Meeting password").fill(o.password);
  if (o.camera === false) await p.getByRole("button", { name: "Stop video" }).click();
  if (o.mic === false) await p.getByRole("button", { name: "Mute microphone" }).click();
  await p.getByRole("button", { name: /^(Join|Start) meeting$/ }).click();
}
export async function waitLive(p: Page) { await expect(p.getByTestId("room")).toHaveAttribute("data-phase", "live", { timeout: 30_000 }); }

export async function startAsHost(p: Page, code: string, name = "Hana") {
  // From the create screen, the host presses "Start meeting", which keeps any #k= key.
  await p.getByRole("button", { name: "Start meeting" }).click();
  await expect(p).toHaveURL(new RegExp(`/j/${code}`));
  await submitPrejoin(p, name);
  await waitLive(p);
}

export async function openPanel(p: Page, name: "People" | "Chat") {
  const btn = p.getByRole("button", { name, exact: true });
  if ((await btn.getAttribute("aria-expanded")) !== "true") await btn.click();
  await expect(p.getByRole("complementary", { name })).toBeVisible();
}

/** Video from another person is decoded and the frame counter keeps rising. */
export async function expectRemoteVideoFlowing(p: Page) {
  const frames = () => p.evaluate(() => document.querySelector<HTMLVideoElement>('[data-remote-video="true"] video')?.getVideoPlaybackQuality().totalVideoFrames ?? -1);
  await p.waitForFunction(() => {
    const v = document.querySelector<HTMLVideoElement>('[data-remote-video="true"] video');
    return !!v && v.videoWidth > 0 && v.getVideoPlaybackQuality().totalVideoFrames > 5;
  }, null, { timeout: 20_000 });
  const a = await frames(); await p.waitForTimeout(1500); const b = await frames();
  expect(b, "decoded frames must keep increasing").toBeGreaterThan(a);
}

/** Measures the loudest sample in remote audio over a few seconds. The fake microphone beeps. */
export async function remoteAudioPeak(p: Page, ms = 5000): Promise<number> {
  return p.evaluate(async (dur) => {
    const el = [...document.querySelectorAll("audio")].find((a) => (a.srcObject as MediaStream | null)?.getAudioTracks().length);
    if (!el) return -1;
    const ctx = new AudioContext(); await ctx.resume();
    const an = ctx.createAnalyser(); an.fftSize = 2048;
    ctx.createMediaStreamSource(el.srcObject as MediaStream).connect(an);
    const buf = new Float32Array(an.fftSize); let peak = 0; const end = performance.now() + dur;
    while (performance.now() < end) { an.getFloatTimeDomainData(buf); for (const x of buf) peak = Math.max(peak, Math.abs(x)); await new Promise((r) => setTimeout(r, 40)); }
    await ctx.close(); return peak;
  }, ms);
}

export const db = () => new pg.Pool({ connectionString: process.env.DATABASE_URL ?? "postgres://t:t@127.0.0.1/vc", max: 2 });
