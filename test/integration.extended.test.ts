// Needs Postgres (migrated), Redis and livekit-server --config infra/livekit.test.yaml
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { AudioSource, LocalAudioTrack, RoomEvent, TrackPublishOptions, TrackSource, dispose } from "@livekit/rtc-node";
import { drainOutbox } from "../src/server/adapters/outbox-worker";
import { housekeeping } from "../src/server/adapters/housekeeping";
import { createMeeting, listRoster, lookupMeeting, moderateAs, sha256, updateMeeting } from "../src/server/use-cases";
import { as, admitted, connect, deps, join, lk, nextIp, pool, start, stop, until } from "./harness";

before(start);
after(async () => { await stop(); await dispose(); });

async function make(o: { mode?: "one_to_one" | "group"; password?: string; waitingRoom?: boolean; e2ee?: boolean } = {}) {
  const r = await createMeeting(deps, { ip: nextIp(), mode: o.mode ?? "group", password: o.password, waitingRoom: o.waitingRoom ?? false, e2ee: o.e2ee ?? false });
  assert.equal(r.status, "created");
  if (r.status !== "created") throw new Error("unreachable");
  return r;
}
const row = async (id: string) => (await pool.query(`SELECT * FROM meetings WHERE id = $1`, [id])).rows[0];

test("create: limits follow the plan, secrets are stored hashed, creation is rate limited", async () => {
  const one = await make({ mode: "one_to_one" });
  const grp = await make({ mode: "group", password: "correct horse", e2ee: true });
  const a = await row(one.meetingId), b = await row(grp.meetingId);
  assert.deepEqual([a.max_participants, a.max_minutes, a.status], [2, 1440, "created"]);
  assert.deepEqual([b.max_participants, b.max_minutes, b.e2ee], [8, 60, true]);
  assert.equal(a.host_secret_hash, sha256(one.hostSecret));
  assert.notEqual(a.host_secret_hash, one.hostSecret);
  assert.ok(b.password_hash.includes(".") && !b.password_hash.includes("correct horse"));
  assert.match(one.code, /^[a-hjkmnp-z]{3}-[a-hjkmnp-z]{4}-[a-hjkmnp-z]{3}$/);

  const ip = nextIp(); // 20 per 10 minutes per IP
  const out = [];
  for (let i = 0; i < 22; i++) out.push(await createMeeting(deps, { ip, mode: "group", waitingRoom: true, e2ee: false }));
  assert.equal(out.filter((r) => r.status === "created").length, 20);
  assert.deepEqual(out[21], { status: "error", error: "rate_limited" });
});

test("first admission starts the plan clock; the time limit ends the meeting and kicks everyone out", async () => {
  const m = await make({ mode: "group" });
  assert.equal((await row(m.meetingId)).started_at, null);
  const host = admitted(await join(m.code, { hostSecret: m.hostSecret }));
  const minutes = (host.endsAt.getTime() - Date.now()) / 60_000;
  assert.ok(minutes > 59 && minutes <= 60, `endsAt should be ~60 min away, was ${minutes}`);
  assert.ok((await row(m.meetingId)).started_at);

  const room = await connect(host.token);
  let left = false; room.on(RoomEvent.Disconnected, () => { left = true; });
  await pool.query(`UPDATE meetings SET expires_at = now() - interval '1 second' WHERE id = $1`, [m.meetingId]); // time passes
  const report = await housekeeping(pool, 30);
  assert.ok(report.endedOverLimit >= 1);
  assert.equal((await row(m.meetingId)).status, "ended");
  await drainOutbox(pool, lk.media);
  await until(() => left, 5000, "room deletion to disconnect the host");
  assert.deepEqual(await join(m.code, { hostSecret: m.hostSecret }), { status: "error", error: "not_found" });
});

test("housekeeping: unused meetings expire, retention deletes old records but keeps recent ones", async () => {
  const unused = await make();
  await pool.query(`UPDATE meetings SET expires_at = now() - interval '1 minute' WHERE id = $1`, [unused.meetingId]);
  const old = await make(), recent = await make();
  admitted(await join(old.code, { hostSecret: old.hostSecret }));
  admitted(await join(recent.code, { hostSecret: recent.hostSecret }));
  await pool.query(`UPDATE meetings SET status='ended', ended_at = now() - interval '40 days' WHERE id = $1`, [old.meetingId]);
  await pool.query(`UPDATE meetings SET status='ended', ended_at = now() - interval '10 days' WHERE id = $1`, [recent.meetingId]);

  const r = await housekeeping(pool, 30);
  assert.ok(r.expiredUnused >= 1 && r.purgedMeetings >= 1);
  assert.equal((await row(unused.meetingId)).status, "expired");
  assert.equal(await row(old.meetingId), undefined);
  assert.equal((await pool.query(`SELECT 1 FROM participants WHERE meeting_id = $1`, [old.meetingId])).rowCount, 0, "participants cascade");
  assert.ok(await row(recent.meetingId));
});

test("lookup: the password hint is per caller; unknown, ended and expired codes look identical", async () => {
  const m = await make({ password: "open sesame" });
  const stranger = await lookupMeeting(deps, { code: m.code, ip: nextIp(), secrets: as({}) });
  assert.deepEqual(stranger, { status: "ok", passwordRequired: true, e2ee: false, isHost: false });
  const asHost = await lookupMeeting(deps, { code: m.code, ip: nextIp(), secrets: as({ hostSecret: m.hostSecret }) });
  assert.deepEqual(asHost, { status: "ok", passwordRequired: false, e2ee: false, isHost: true });

  const g = await join(m.code, {}, { password: "open sesame" });
  assert.equal(g.status, "admitted");
  const known = await lookupMeeting(deps, { code: m.code, ip: nextIp(), secrets: as({ rejoinSecret: (g as { rejoinSecret: string }).rejoinSecret }) });
  assert.equal(known.status === "ok" && known.passwordRequired, false);

  const ended = await make(), expired = await make();
  await pool.query(`UPDATE meetings SET status='ended' WHERE id=$1`, [ended.meetingId]);
  await pool.query(`UPDATE meetings SET expires_at = now() - interval '1 second' WHERE id=$1`, [expired.meetingId]);
  const results = await Promise.all(["zzz-zzzz-zzz", ended.code, expired.code].map((code) => lookupMeeting(deps, { code, ip: nextIp(), secrets: as({}) })));
  for (const r of results) assert.deepEqual(r, { status: "error", error: "not_found" });
});

test("lock: only moderators lock; a locked meeting refuses strangers but lets a known guest rejoin", async () => {
  const m = await make();
  const host = admitted(await join(m.code, { hostSecret: m.hostSecret }));
  const guest = admitted(await join(m.code));
  const c = (s: { rejoinSecret?: string }) => ({ code: m.code, ip: nextIp(), secrets: as(s) });

  assert.equal(await updateMeeting(deps, { ...c({ rejoinSecret: guest.rejoinSecret }), locked: true }), "forbidden");
  assert.equal(await updateMeeting(deps, { ...c({}), locked: true }), "forbidden", "no cookie at all");
  assert.equal(await updateMeeting(deps, { ...c({ rejoinSecret: host.rejoinSecret }), locked: true }), "ok");

  assert.deepEqual(await join(m.code), { status: "error", error: "forbidden" });
  admitted(await join(m.code, { rejoinSecret: guest.rejoinSecret })); // a known guest may come back
  assert.equal(await updateMeeting(deps, { ...c({ rejoinSecret: host.rejoinSecret }), locked: false, waitingRoom: true }), "ok");
  assert.equal((await join(m.code)).status, "waiting", "unlocked, and the waiting room is now on");
});

test("roster: guests are refused, moderators see the waiting guest, and no secrets leak", async () => {
  const m = await make({ waitingRoom: true });
  const host = admitted(await join(m.code, { hostSecret: m.hostSecret }));
  const g = await join(m.code, {}, { displayName: "Priya" });
  assert.equal(g.status, "waiting"); if (g.status !== "waiting") return;
  const call = (rejoinSecret?: string) => listRoster(deps, { code: m.code, ip: nextIp(), secrets: as({ rejoinSecret }) });

  assert.deepEqual(await call(g.rejoinSecret), { status: "error", error: "forbidden" });
  assert.deepEqual(await call(undefined), { status: "error", error: "forbidden" });
  const r = await call(host.rejoinSecret);
  assert.equal(r.status, "ok"); if (r.status !== "ok") return;
  assert.deepEqual(r.participants.map((p) => [p.displayName, p.state, p.role]).sort(), [["Guest", "admitted", "host"], ["Priya", "waiting", "guest"]].sort());
  assert.equal(r.meeting.hostPresent, true);
  const dump = JSON.stringify(r);
  for (const secret of [host.rejoinSecret, g.rejoinSecret, m.hostSecret, sha256(g.rejoinSecret), sha256(m.hostSecret)])
    assert.ok(!dump.includes(secret), "roster must never contain a secret or its hash");

  const priya = r.participants.find((p) => p.displayName === "Priya")!;
  const mod = (action: "admit" | "promote", targetId: string, s = host.rejoinSecret) =>
    moderateAs(deps, { code: m.code, ip: nextIp(), secrets: as({ rejoinSecret: s }), action, targetId });
  assert.equal(await mod("admit", priya.id, g.rejoinSecret), "forbidden", "a waiting guest cannot admit themselves");
  assert.equal(await mod("admit", priya.id), "ok");
  assert.equal(await mod("promote", priya.id), "ok");
  assert.equal((await call(g.rejoinSecret)).status, "ok", "a promoted co-host may read the roster");
});

test("co-host takes over only while no host is admitted; nobody targets themselves or the host", async () => {
  const m = await make();
  const host = admitted(await join(m.code, { hostSecret: m.hostSecret }));
  const co = admitted(await join(m.code, {}, { displayName: "Co" }));
  const guest = admitted(await join(m.code, {}, { displayName: "Gu" }));
  const ids = Object.fromEntries((await pool.query(`SELECT id, display_name FROM participants WHERE meeting_id=$1`, [m.meetingId])).rows.map((r) => [r.display_name, r.id as string]));
  const act = (s: string, action: "promote" | "end" | "mute" | "remove", targetId?: string) =>
    moderateAs(deps, { code: m.code, ip: nextIp(), secrets: as({ rejoinSecret: s }), action, targetId });
  const lock = (s: string) => updateMeeting(deps, { code: m.code, ip: nextIp(), secrets: as({ rejoinSecret: s }), locked: true });

  assert.equal(await act(host.rejoinSecret, "promote", ids["Co"]), "ok");
  assert.equal(await act(co.rejoinSecret, "end"), "forbidden", "host is present");
  assert.equal(await lock(co.rejoinSecret), "forbidden", "host is present");
  assert.equal(await act(co.rejoinSecret, "mute", ids["Gu"]), "ok", "a co-host may always mute");
  assert.equal(await act(co.rejoinSecret, "mute", host.identity), "forbidden", "never against the host");
  assert.equal(await act(co.rejoinSecret, "remove", host.identity), "forbidden");
  assert.equal(await act(co.rejoinSecret, "remove", co.identity), "forbidden", "not against yourself");
  assert.equal(await act(host.rejoinSecret, "promote", host.identity), "forbidden");
  assert.equal(await act(guest.rejoinSecret, "mute", ids["Co"]), "forbidden", "guests have no moderation");

  // The host disconnects: the webhook handler moves them to "left" (state asserted directly here; the real path is covered elsewhere).
  await pool.query(`UPDATE participants SET state='left' WHERE id=$1`, [host.identity]);
  assert.equal(await lock(co.rejoinSecret), "ok", "takeover");
  assert.equal(await act(co.rejoinSecret, "end"), "ok", "takeover");
  assert.equal((await row(m.meetingId)).status, "ended");
});

test("mute: the server mutes the microphone through the outbox, and only moderators may ask", async () => {
  const m = await make();
  const host = admitted(await join(m.code, { hostSecret: m.hostSecret }));
  const guest = admitted(await join(m.code, {}, { displayName: "Gu" }));
  const hostRoom = await connect(host.token), guestRoom = await connect(guest.token);

  const source = new AudioSource(48000, 1);
  const track = LocalAudioTrack.createAudioTrack("mic", source);
  await guestRoom.localParticipant!.publishTrack(track, new TrackPublishOptions({ source: TrackSource.SOURCE_MICROPHONE }));
  const seenByHost = () => hostRoom.remoteParticipants.get(guest.identity)?.trackPublications.values().next().value;
  await until(() => !!seenByHost(), 8000, "host to see the guest microphone");
  assert.equal(seenByHost()!.muted, false);

  const mute = (s: string, target: string) =>
    moderateAs(deps, { code: m.code, ip: nextIp(), secrets: as({ rejoinSecret: s }), action: "mute", targetId: target });
  assert.equal(await mute(guest.rejoinSecret, host.identity), "forbidden");
  assert.equal(await mute(host.rejoinSecret, guest.identity), "ok");
  await drainOutbox(pool, lk.media);
  await until(() => seenByHost()!.muted === true, 5000, "the microphone to be muted");

  await hostRoom.disconnect(); await guestRoom.disconnect(); await source.close();
});

test("promote pushes the role into signed metadata, and a client cannot forge its own", async () => {
  const m = await make();
  const host = admitted(await join(m.code, { hostSecret: m.hostSecret }));
  const guest = admitted(await join(m.code, {}, { displayName: "Gu" }));
  const guestRoom = await connect(guest.token);
  const role = async () => JSON.parse((await lk.rooms.getParticipant(m.meetingId, guest.identity)).metadata).role as string;
  assert.equal(await role(), "guest");

  await guestRoom.localParticipant!.updateMetadata(JSON.stringify({ role: "host" })).catch(() => undefined); // an attempted forgery
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(await role(), "guest", "canUpdateOwnMetadata is false, so the attempt changes nothing");

  assert.equal(await moderateAs(deps, { code: m.code, ip: nextIp(), secrets: as({ rejoinSecret: host.rejoinSecret }), action: "promote", targetId: guest.identity }), "ok");
  await drainOutbox(pool, lk.media);
  await until(async () => (await role()) === "cohost", 5000, "role metadata to update");
  await guestRoom.disconnect();
});
