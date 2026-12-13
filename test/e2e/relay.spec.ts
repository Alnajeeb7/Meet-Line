import { expect, test } from "@playwright/test";
import { createMeeting, expectRemoteVideoFlowing, person, remoteAudioPeak, submitPrejoin, waitLive } from "./helpers";

// Needs LiveKit started with infra/livekit.relay.yaml (its built-in TURN server). See README "Verifying the relay path".
test("forced relay: with direct paths disabled, the call still carries audio and video, and says it is relayed", async ({ browser }) => {
  test.setTimeout(150_000);
  const host = await person(browser, "Hana"), guest = await person(browser, "Gabe");
  const code = await createMeeting(host.page, { waitingRoom: false });
  await host.page.getByRole("button", { name: "Start meeting" }).click();
  await host.page.goto(`/j/${code}?relay=1`);
  await submitPrejoin(host.page, "Hana"); await waitLive(host.page);
  await guest.page.goto(`/j/${code}?relay=1`); await submitPrejoin(guest.page, "Gabe"); await waitLive(guest.page);
  await expectRemoteVideoFlowing(host.page); await expectRemoteVideoFlowing(guest.page);
  expect(await remoteAudioPeak(guest.page, 4000)).toBeGreaterThan(0.01);
  await expect(guest.page.getByRole("button", { name: /^Connection: (Good|Unstable|Poor)/ })).toBeVisible({ timeout: 30_000 });
  await guest.page.getByRole("button", { name: /^Connection:/ }).click();
  await expect(guest.page.getByRole("dialog", { name: "Connection details" })).toContainText(/Path\s*Relayed \(TURN\)/);
  for (const p of [host, guest]) await p.ctx.close();
});
