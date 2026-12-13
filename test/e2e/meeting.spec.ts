import { expect, test, type Browser } from "@playwright/test";
import { createMeeting, expectRemoteVideoFlowing, openPanel, person, remoteAudioPeak, startAsHost, submitPrejoin, waitLive, type Person } from "./helpers";

test.describe.serial("a full meeting, with real browsers and real media", () => {
  let host: Person, guest: Person, code: string;
  test.beforeAll(async ({ browser }: { browser: Browser }) => { host = await person(browser, "Hana"); guest = await person(browser, "Gabe"); });
  test.afterAll(async () => { for (const p of [host, guest]) { await p?.ctx.close(); } });

  test("the host creates a meeting and starts it", async () => {
    code = await createMeeting(host.page);
    await startAsHost(host.page, code, "Hana");
    await expect(host.page.getByRole("group", { name: "Hana (you)" })).toBeVisible();
    await expect(host.page.getByText("You're the only one here")).toBeVisible();
    // Local camera is really capturing: the self tile has a playing video with non-zero size.
    await host.page.waitForFunction(() => { const v = document.querySelector("video"); return !!v && v.videoWidth > 0; });
  });

  test("a guest is held in the waiting room until the host admits them", async () => {
    await guest.page.goto(`/j/${code}`);
    await submitPrejoin(guest.page, "Gabe");
    await expect(guest.page.getByRole("heading", { name: "Waiting for the host to let you in" })).toBeVisible();
    await expect(guest.page.getByTestId("room")).toHaveCount(0);

    await openPanel(host.page, "People");
    await expect(host.page.getByText("Gabe is waiting to join")).toBeVisible({ timeout: 10_000 });
    await expect(host.page.getByRole("region", { name: "Waiting room" }).getByText("Gabe")).toBeVisible();
    await host.page.getByRole("button", { name: "Admit Gabe" }).click();
    await waitLive(guest.page);
  });

  test("video and audio really flow in both directions", async () => {
    await expectRemoteVideoFlowing(host.page);
    await expectRemoteVideoFlowing(guest.page);
    expect(await remoteAudioPeak(host.page), "host hears the guest's microphone").toBeGreaterThan(0.01);
    expect(await remoteAudioPeak(guest.page), "guest hears the host's microphone").toBeGreaterThan(0.01);
    // Names, roles and labels: guests are labelled so nobody can pose as the host.
    await expect(guest.page.getByRole("group", { name: "Hana" })).toContainText("Host");
    await expect(host.page.getByRole("group", { name: "Gabe" })).toContainText("Guest");
  });

  test("chat is delivered to the other person and rendered as plain text", async () => {
    await openPanel(guest.page, "Chat");
    const evil = `<img src=x onerror="window.__xss=1"> hello host`;
    await guest.page.getByRole("textbox", { name: "Message" }).fill(evil);
    await guest.page.getByRole("button", { name: "Send message" }).click();
    await openPanel(host.page, "Chat");
    await expect(host.page.getByRole("log").getByText(evil)).toBeVisible();
    expect(await host.page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
    expect(await host.page.locator("[role=log] img").count()).toBe(0);
  });

  test("the host can mute a guest, but never switch their microphone on", async () => {
    await openPanel(host.page, "People");
    await host.page.getByRole("button", { name: "Actions for Gabe" }).click();
    await host.page.getByRole("menuitem", { name: "Mute" }).click();
    await expect(guest.page.getByText("A host muted your microphone")).toBeVisible({ timeout: 10_000 });
    await expect(guest.page.getByRole("button", { name: "Unmute microphone" })).toBeVisible();
    // The guest can unmute themselves, and nothing the host has can turn it on for them.
    await host.page.getByRole("button", { name: "Actions for Gabe" }).click();
    await expect(host.page.getByRole("menuitem", { name: "Mute" })).toHaveCount(0); // already muted: nothing to offer
    await host.page.keyboard.press("Escape");
    await guest.page.getByRole("button", { name: "Unmute microphone" }).click();
    await expect(guest.page.getByRole("button", { name: "Mute microphone" })).toBeVisible();
  });

  test("promoting a guest gives them moderator tools immediately", async () => {
    await host.page.getByRole("button", { name: "Actions for Gabe" }).click();
    await host.page.getByRole("menuitem", { name: "Make co-host" }).click();
    await expect(host.page.getByText("Gabe is now a co-host")).toBeVisible();
    await expect(host.page.getByRole("group", { name: "Gabe" })).toContainText("Co-host", { timeout: 10_000 });
    await openPanel(guest.page, "People");
    await expect(guest.page.getByRole("region", { name: "Waiting room" })).toBeVisible({ timeout: 10_000 }); // moderators see the waiting room
    // Host still present: the co-host cannot end the meeting for everyone.
    await guest.page.getByRole("button", { name: "More options" }).click();
    await expect(guest.page.getByRole("menuitem", { name: "End meeting for everyone" })).toHaveCount(0);
    await guest.page.keyboard.press("Escape");
  });

  test("a locked meeting refuses newcomers with a clear message", async ({ browser }) => {
    await host.page.getByRole("button", { name: "More options" }).click();
    await host.page.getByRole("menuitem", { name: "Lock meeting" }).click();
    await expect(host.page.getByText("Locked", { exact: true })).toBeVisible({ timeout: 10_000 });
    const late = await person(browser, "Late");
    await late.page.goto(`/j/${code}`);
    await submitPrejoin(late.page, "Late");
    await expect(late.page.getByRole("heading", { name: "You can't join this meeting" })).toBeVisible();
    await late.ctx.close();
    await host.page.getByRole("button", { name: "More options" }).click();
    await host.page.getByRole("menuitem", { name: "Unlock meeting" }).click();
    await expect(host.page.getByText("Locked", { exact: true })).toHaveCount(0, { timeout: 10_000 });
  });

  test("removing someone disconnects them and blocks them from coming back", async () => {
    await host.page.getByRole("button", { name: "Actions for Gabe" }).click();
    await host.page.getByRole("menuitem", { name: "Remove from meeting" }).click();
    await host.page.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(guest.page).toHaveURL(/\/ended\?reason=removed/, { timeout: 15_000 });
    await expect(guest.page.getByRole("heading", { name: "You were removed from the meeting" })).toBeVisible();
    await expect(guest.page.getByRole("link", { name: "Rejoin" })).toHaveCount(0);
    await guest.page.goto(`/j/${code}`);
    await submitPrejoin(guest.page, "Gabe");
    await expect(guest.page.getByRole("heading", { name: "You can't join this meeting" })).toBeVisible();
  });

  test("the host can leave and come back, and the meeting stays open meanwhile", async ({ browser }) => {
    const other = await person(browser, "Omar");
    await other.page.goto(`/j/${code}`); await submitPrejoin(other.page, "Omar");
    await openPanel(host.page, "People");
    await host.page.getByRole("button", { name: "Admit Omar" }).click({ timeout: 15_000 });
    await waitLive(other.page);

    await host.page.getByRole("button", { name: "Leave meeting" }).click();
    await expect(host.page).toHaveURL(/\/ended\?reason=left/);
    await expect(other.page.getByTestId("room")).toHaveAttribute("data-phase", "live"); // the meeting did not end
    await host.page.getByRole("link", { name: "Rejoin" }).click();
    await submitPrejoin(host.page, "Hana");
    await waitLive(host.page); // the host is recognised: no waiting room
    await expectRemoteVideoFlowing(host.page);
    await host.page.getByRole("group", { name: "Omar" }).waitFor();

    // End for everyone asks for confirmation first.
    await host.page.getByRole("button", { name: "More options" }).click();
    await host.page.getByRole("menuitem", { name: "End meeting for everyone" }).click();
    await expect(host.page.getByRole("dialog", { name: "End the meeting for everyone?" })).toBeVisible();
    await host.page.getByRole("button", { name: "Cancel" }).click();
    await expect(host.page.getByTestId("room")).toHaveAttribute("data-phase", "live");
    await host.page.getByRole("button", { name: "More options" }).click();
    await host.page.getByRole("menuitem", { name: "End meeting for everyone" }).click();
    await host.page.getByRole("button", { name: "End for everyone" }).click();
    await expect(other.page).toHaveURL(/\/ended\?reason=meeting_ended/, { timeout: 15_000 });
    await expect(host.page).toHaveURL(/\/ended\?reason=meeting_ended/, { timeout: 15_000 });

    const lateComer = await person(browser, "Zed");
    await lateComer.page.goto(`/j/${code}`);
    await expect(lateComer.page.getByRole("heading", { name: "Meeting not found" })).toBeVisible();
    for (const p of [other, lateComer]) await p.ctx.close();
  });

  test("no unexpected page errors were logged by any participant", async () => {
    // Deleting a room (End for everyone) makes the media SDK log its data-channel teardown at error level. Only that is allowed.
    const teardown = /DataChannel error on (lossy|reliable): User-Initiated Abort|publisher data channel '[A-Z_]+' closed unexpectedly/;
    for (const p of [host, guest]) expect(p.errors.filter((e) => !teardown.test(e)), `${p.name}'s console errors`).toEqual([]);
  });
});
