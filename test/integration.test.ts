// Needs local Postgres (schema loaded), Redis and livekit-server --config test/livekit.yaml
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import pg from "pg";
import { Redis } from "ioredis";
import { Room, RoomEvent, dispose } from "@livekit/rtc-node";
import { pgStore } from "../src/server/adapters/pg-store";
import { drainOutbox } from "../src/server/adapters/outbox-worker";
import { reconcile } from "../src/server/adapters/reconcile";
import { livekitMedia } from "../src/server/adapters/livekit-media";
import { redisLimiter } from "../src/server/adapters/redis-limiter";
import { generateMeetingCode, hashPassword } from "../src/server/meeting-code";
import { handleMediaEvent, joinMeeting, moderate, sha256, type JoinResult } from "../src/server/use-cases";
import type { Deps } from "../src/server/ports";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL ?? "postgres://t:t@127.0.0.1/vc", max: 20 });
const redis = new Redis();
const URL_ = "http://127.0.0.1:7880";
const lk = livekitMedia(URL_, "devkey", "secretsecretsecretsecretsecretsecret");
const deps: Deps = { store: pgStore(pool), media: lk.media, limiter: redisLimiter(redis), now: () => new Date() };
const seen: string[] = [];

const server = http.createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  try {
    const e = await lk.parseWebhook(body, req.headers.authorization);
    if (e) { seen.push(`${e.type}:${e.identity}`); await handleMediaEvent(deps, e); await drainOutbox(pool, lk.media); }
    res.end();
  } catch (err) { console.error(err); res.statusCode = 500; res.end(); }
});
before(async () => { await redis.flushdb(); await new Promise<void>((r) => server.listen(4000, r)); });
after(async () => { server.close(); redis.disconnect(); await pool.end(); await dispose(); });

async function meeting(o: { waiting?: boolean; password?: string; max?: number } = {}) {
  const code = generateMeetingCode(), hostSecret = randomBytes(32).toString("base64url");
  const { rows } = await pool.query(
    `INSERT INTO meetings (code, host_secret_hash, password_hash, waiting_room, max_participants, expires_at)
     VALUES ($1,$2,$3,$4,$5, now() + interval '1 day') RETURNING id`,
    [code, sha256(hostSecret), o.password ? await hashPassword(o.password) : null, o.waiting ?? false, o.max ?? 8]);
  return { id: rows[0].id as string, code, hostSecret };
}
let ip = 0;
const join = (code: string, extra: object = {}) =>
  joinMeeting(deps, { code, ip: `10.0.0.${++ip}`, displayName: "A", ...extra });
function admitted(r: JoinResult) { assert.equal(r.status, "admitted"); return r as Extract<JoinResult, { status: "admitted" }>; }
async function connect(token: string) {
  const room = new Room();
  await room.connect("ws://127.0.0.1:7880", token, { autoSubscribe: true, dynacast: false });
  return room;
}
async function until(check: () => boolean | Promise<boolean>, ms = 8000) {
  const start = Date.now();
  while (!(await check())) { assert.ok(Date.now() - start < ms, "timed out"); await sleep(50); }
  return Date.now() - start;
}

test("30 simultaneous joins never exceed capacity, and the host seat is kept", async () => {
  const m = await meeting({ max: 8 });
  const results = await Promise.all(Array.from({ length: 30 }, () => join(m.code)));
  assert.equal(results.filter((r) => r.status === "admitted").length, 7);
  assert.equal(results.filter((r) => r.status === "error" && r.error === "meeting_full").length, 23);
  admitted(await join(m.code, { hostSecret: m.hostSecret }));
});

test("waiting guest has no token, cannot self-admit, and is admitted by the host", async () => {
  const m = await meeting({ waiting: true });
  const host = admitted(await join(m.code, { hostSecret: m.hostSecret }));
  const g = await join(m.code);
  assert.equal(g.status, "waiting"); assert.ok(!("token" in g));
  if (g.status !== "waiting") return;
  assert.equal((await join(m.code, { rejoinSecret: g.rejoinSecret })).status, "waiting");
  assert.equal(await moderate(deps, { meetingId: m.id, actorSecret: g.rejoinSecret, action: "admit", targetId: g.identity }), "forbidden");
  assert.equal(await moderate(deps, { meetingId: m.id, actorSecret: host.rejoinSecret, action: "admit", targetId: g.identity }), "ok");
  assert.equal(admitted(await join(m.code, { rejoinSecret: g.rejoinSecret })).identity, g.identity);
});

test("password and rate limit", async () => {
  const m = await meeting({ password: "s3cret" });
  const from = (password: string) => joinMeeting(deps, { code: m.code, ip: "9.9.9.9", displayName: "A", password });
  assert.deepEqual(await from("no"), { status: "error", error: "bad_password" });
  for (let i = 0; i < 7; i++) admitted(await from("s3cret")); // successes do not count
  for (let i = 0; i < 4; i++) await from("no");
  assert.deepEqual(await from("s3cret"), { status: "error", error: "rate_limited" });
});

test("removed user: refused by the API and evicted if the old token is replayed", async (t) => {
  const m = await meeting();
  const host = admitted(await join(m.code, { hostSecret: m.hostSecret }));
  const g = admitted(await join(m.code));
  const hostRoom = await connect(host.token), first = await connect(g.token);
  await until(() => hostRoom.remoteParticipants.has(g.identity));
  assert.equal(await moderate(deps, { meetingId: m.id, actorSecret: host.rejoinSecret, action: "remove", targetId: g.identity }), "ok");
  await drainOutbox(pool, lk.media);
  await until(() => !hostRoom.remoteParticipants.has(g.identity));
  assert.deepEqual(await join(m.code, { rejoinSecret: g.rejoinSecret }), { status: "error", error: "forbidden" });

  await sleep(500);
  const replay = new Room();
  let kicked = false;
  replay.on(RoomEvent.Disconnected, () => { kicked = true; });
  await replay.connect("ws://127.0.0.1:7880", g.token, { autoSubscribe: true, dynacast: false });
  t.diagnostic(`replayed token evicted after ${await until(() => kicked)} ms`);
  await first.disconnect(); await hostRoom.disconnect();
});

test("duplicate and stale webhooks do not corrupt state", async () => {
  const m = await meeting();
  const g = admitted(await join(m.code));
  const base = { room: m.id, identity: g.identity };
  const state = async () => (await pool.query(`SELECT state, session_sid FROM participants WHERE id=$1`, [g.identity])).rows[0];
  await handleMediaEvent(deps, { ...base, id: `${m.id}-1`, type: "participant_joined", sid: "new", at: 200 });
  await handleMediaEvent(deps, { ...base, id: `${m.id}-2`, type: "participant_left", sid: "old", at: 100 });
  await handleMediaEvent(deps, { ...base, id: `${m.id}-3`, type: "participant_joined", sid: "old", at: 100 });
  assert.deepEqual(await state(), { state: "admitted", session_sid: "new" });
  const left = { ...base, id: `${m.id}-4`, type: "participant_left" as const, sid: "new", at: 300 };
  await handleMediaEvent(deps, left); await handleMediaEvent(deps, left);
  assert.deepEqual(await state(), { state: "left", session_sid: null });
});

test("end for all: room deleted, API closed, old token refused", async () => {
  const m = await meeting();
  const host = admitted(await join(m.code, { hostSecret: m.hostSecret }));
  const g = admitted(await join(m.code));
  const room = await connect(g.token);
  assert.equal(await moderate(deps, { meetingId: m.id, actorSecret: host.rejoinSecret, action: "end" }), "ok");
  await drainOutbox(pool, lk.media);
  assert.deepEqual(await join(m.code), { status: "error", error: "not_found" });
  assert.equal((await lk.rooms.listRooms([m.id])).length, 0);
  await sleep(500);
  await assert.rejects(connect(g.token));
  await room.disconnect();
});

test("outbox retries after a media server failure", async () => {
  const m = await meeting();
  await pool.query(`INSERT INTO outbox (action, room) VALUES ('delete_room', $1)`, [m.id]);
  const row = async () => (await pool.query(`SELECT attempts, done_at, last_error FROM outbox WHERE room=$1`, [m.id])).rows[0];
  await drainOutbox(pool, { ...lk.media, deleteRoom: async () => { throw new Error("down"); } });
  assert.match((await row()).last_error, /down/);
  assert.equal((await row()).done_at, null);
  await pool.query(`UPDATE outbox SET run_after = now() WHERE room=$1`, [m.id]);
  await drainOutbox(pool, lk.media);
  assert.ok((await row()).done_at);
});

test("reconcile repairs a lost participant_left", async () => {
  const m = await meeting();
  const g = admitted(await join(m.code));
  await pool.query(`UPDATE participants SET session_sid = 'PA_lost' WHERE id = $1`, [g.identity]);
  await reconcile(deps, pool, lk.rooms);
  const { rows } = await pool.query(`SELECT state, session_sid FROM participants WHERE id = $1`, [g.identity]);
  assert.deepEqual(rows[0], { state: "left", session_sid: null });
});
