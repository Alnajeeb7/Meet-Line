import { expect, test } from "@playwright/test";
import { createMeeting, db, expectRemoteVideoFlowing, openPanel, person, startAsHost, submitPrejoin, waitLive } from "./helpers";

test("password: wrong then right; a host never needs it; waiting room off means straight in", async ({ browser }) => {
  const host = await person(browser, "Hana"), g = await person(browser, "Gabe");
  const code = await createMeeting(host.page, { password: "open-sesame", waitingRoom: false });
  await startAsHost(host.page, code, "Hana"); // the host is recognised and is not asked for the password

  await g.page.goto(`/j/${code}`);
  await submitPrejoin(g.page, "Gabe", { password: "nope-nope" });
  await expect(g.page.getByRole("alert").filter({ hasText: "That password isn't right." })).toBeVisible();
  await expect(g.page.getByLabel("Meeting password")).toBeVisible();      // still on the form
  await expect(g.page.locator("video")).toBeVisible();                     // and the preview came back after the failed attempt
  await g.page.getByLabel("Meeting password").fill("open-sesame");
  await g.page.getByRole("button", { name: "Join meeting" }).click();
  await waitLive(g.page);                                                  // no waiting room, straight in
  await expectRemoteVideoFlowing(g.page);
  for (const p of [host, g]) await p.ctx.close();
});

test("brute force: the sixth wrong password from one address is refused with a clear message", async ({ browser }) => {
  const host = await person(browser, "Hana"), eve = await person(browser, "Eve");
  const code = await createMeeting(host.page, { password: "correct-horse", waitingRoom: false });
  await eve.page.goto(`/j/${code}`);
  await eve.page.getByLabel("Your name").fill("Eve");
  for (let i = 0; i < 5; i++) {
    await eve.page.getByLabel("Meeting password").fill(`guess-${i}`);
    await eve.page.getByRole("button", { name: "Join meeting" }).click();
    await expect(eve.page.getByText("That password isn't right.")).toBeVisible();
  }
  await eve.page.getByLabel("Meeting password").fill("correct-horse");   // even the right password is refused once limited
  await eve.page.getByRole("button", { name: "Join meeting" }).click();
  await expect(eve.page.getByText(/Too many attempts/)).toBeVisible();
  for (const p of [host, eve]) await p.ctx.close();
});

test("denying a waiting guest keeps them out and tells them plainly", async ({ browser }) => {
  const host = await person(browser, "Hana"), g = await person(browser, "Gabe");
  const code = await createMeeting(host.page);
  await startAsHost(host.page, code, "Hana");
  await g.page.goto(`/j/${code}`); await submitPrejoin(g.page, "Gabe");
  await openPanel(host.page, "People");
  await host.page.getByRole("button", { name: "Deny Gabe" }).click();
  await expect(g.page.getByRole("heading", { name: "You can't join this meeting" })).toBeVisible({ timeout: 15_000 });
  await expect(host.page.getByRole("region", { name: "Waiting room" }).getByText("No one is waiting.")).toBeVisible({ timeout: 10_000 });
  for (const p of [host, g]) await p.ctx.close();
});

test("a one-to-one meeting has exactly two seats", async ({ browser }) => {
  const host = await person(browser, "Hana"), a = await person(browser, "Ann"), b = await person(browser, "Bob");
  const code = await createMeeting(host.page, { mode: "one_to_one", waitingRoom: false });
  await startAsHost(host.page, code, "Hana");
  await a.page.goto(`/j/${code}`); await submitPrejoin(a.page, "Ann"); await waitLive(a.page);
  await b.page.goto(`/j/${code}`); await submitPrejoin(b.page, "Bob");
  await expect(b.page.getByText("This meeting is full right now.")).toBeVisible({ timeout: 15_000 });
  for (const p of [host, a, b]) await p.ctx.close();
});

test("plan time limit: a warning appears five minutes before, and the worker ends the meeting at the limit", async ({ browser }) => {
  test.setTimeout(150_000);
  const pool = db();
  const host = await person(browser, "Hana"), g = await person(browser, "Gabe");
  const code = await createMeeting(host.page, { waitingRoom: false });
  await startAsHost(host.page, code, "Hana");
  await g.page.goto(`/j/${code}`); await submitPrejoin(g.page, "Gabe"); await waitLive(g.page);
  await expect(host.page.getByText(/This meeting ends in/)).toHaveCount(0);

  await pool.query(`UPDATE meetings SET expires_at = now() + interval '4 minutes' WHERE code = $1`, [code]);
  await expect(host.page.getByText(/This meeting ends in [34]:\d\d because of the free plan/)).toBeVisible({ timeout: 15_000 }); // roster poll carries the new deadline

  await pool.query(`UPDATE meetings SET expires_at = now() + interval '2 seconds' WHERE code = $1`, [code]);
  await expect(host.page).toHaveURL(/\/ended\?reason=meeting_ended/, { timeout: 45_000 });   // worker housekeeping runs every 15 s
  await expect(g.page).toHaveURL(/\/ended\?reason=meeting_ended/, { timeout: 15_000 });
  const { rows } = await pool.query(`SELECT status FROM meetings WHERE code = $1`, [code]);
  expect(rows[0].status).toBe("ended");
  await pool.end();
  for (const p of [host, g]) await p.ctx.close();
});
