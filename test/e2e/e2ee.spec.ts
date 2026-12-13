import { expect, test } from "@playwright/test";
import { createMeeting, expectRemoteVideoFlowing, openPanel, person, remoteAudioPeak, startAsHost, submitPrejoin, waitLive } from "./helpers";

// The skill: "claim E2EE only after verifying that a client with the wrong key gets no usable media or data".
test("end-to-end encryption: right key works, wrong key gets nothing, no key can't join, and the key never reaches the server", async ({ browser }) => {
  test.setTimeout(240_000);
  const host = await person(browser, "Hana"), guest = await person(browser, "Gabe"), spy = await person(browser, "Mallory"), nokey = await person(browser, "Nora");

  // Every request any browser makes is recorded, so we can prove the key never leaves the browser.
  const sent: string[] = [];
  for (const p of [host, guest, spy]) p.page.on("request", (r) => { sent.push(r.url(), r.postData() ?? "", JSON.stringify(r.headers())); });

  const code = await createMeeting(host.page, { e2ee: true, waitingRoom: false });
  const link = await host.page.getByLabel("Invite link").inputValue();
  const key = new URL(link).hash.replace("#k=", "");
  expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
  await expect(host.page.getByText("The encryption key is part of this link")).toBeVisible();
  await startAsHost(host.page, code, "Hana");
  await expect(host.page.getByText("End-to-end encrypted").first()).toBeVisible();

  // Right key: a normal call, with real decoded video and audible audio.
  await guest.page.goto(link);
  await submitPrejoin(guest.page, "Gabe"); await waitLive(guest.page);
  await expect(guest.page.getByText("End-to-end encrypted").first()).toBeVisible();
  await expectRemoteVideoFlowing(host.page); await expectRemoteVideoFlowing(guest.page);
  expect(await remoteAudioPeak(guest.page, 4000)).toBeGreaterThan(0.01);
  await openPanel(host.page, "Chat"); await openPanel(guest.page, "Chat");
  await host.page.getByRole("textbox", { name: "Message" }).fill("the secret plan");
  await host.page.getByRole("button", { name: "Send message" }).click();
  await expect(guest.page.getByRole("log").getByText("the secret plan")).toBeVisible({ timeout: 10_000 });

  // No key at all: the meeting code alone is not enough to even try.
  await nokey.page.goto(`/j/${code}`);
  await expect(nokey.page.getByText("This meeting is end-to-end encrypted")).toBeVisible();
  await expect(nokey.page.getByLabel("Your name")).toHaveCount(0);
  await expect(nokey.page.getByRole("button", { name: /Join meeting/ })).toHaveCount(0);

  // Wrong key: the server lets them in (it cannot tell), but they get no usable media and no readable chat.
  const wrong = key.split("").reverse().join("");
  await spy.page.goto(`/j/${code}#k=${wrong}`);
  await submitPrejoin(spy.page, "Mallory"); await waitLive(spy.page);
  await expect(spy.page.getByText("could not be decrypted")).toHaveCount(1, { timeout: 20_000 }); // the SDK itself reports the failure
  await spy.page.waitForTimeout(6000);
  const q = await spy.page.evaluate(() => [...document.querySelectorAll<HTMLVideoElement>('[data-remote-video="true"] video')].map((v) => ({ w: v.videoWidth, frames: v.getVideoPlaybackQuality().totalVideoFrames })));
  // Positive controls first: the wrong-key client really is subscribed to media, so "nothing decoded" is meaningful.
  expect(q.length, "wrong-key client must have remote video elements (otherwise this check proves nothing)").toBeGreaterThan(0);
  expect(q.every((v) => v.w === 0 || v.frames <= 2), `wrong key must not decode video: ${JSON.stringify(q)}`).toBe(true);
  const spyAudio = await remoteAudioPeak(spy.page, 3000);
  expect(spyAudio, "wrong-key client must have a remote audio element").toBeGreaterThanOrEqual(0);
  expect(spyAudio, "wrong key must not yield audible audio").toBeLessThan(0.01);
  await openPanel(spy.page, "Chat");
  await host.page.getByRole("textbox", { name: "Message" }).fill("second secret");
  await host.page.getByRole("button", { name: "Send message" }).click();
  await expect(guest.page.getByRole("log").getByText("second secret")).toBeVisible({ timeout: 10_000 }); // delivered to the right-key peer...
  await spy.page.waitForTimeout(3000);
  await expect(spy.page.getByRole("log").getByText(/secret/)).toHaveCount(0);                              // ...and unreadable to the wrong-key peer

  // The key is only ever in the URL fragment, which browsers do not send.
  const leaks = sent.filter((s) => s.includes(key) || s.includes(wrong));
  expect(leaks, "the key must never appear in any request URL, body or header").toEqual([]);
  for (const p of [host, guest, spy, nokey]) await p.ctx.close();
});
