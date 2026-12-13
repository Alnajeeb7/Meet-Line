// Shared wiring for integration tests: real Postgres, Redis and LiveKit. Nothing is mocked.
import http from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
import pg from "pg";
import { Redis } from "ioredis";
import { Room } from "@livekit/rtc-node";
import { pgStore } from "../src/server/adapters/pg-store";
import { drainOutbox } from "../src/server/adapters/outbox-worker";
import { livekitMedia } from "../src/server/adapters/livekit-media";
import { redisLimiter } from "../src/server/adapters/redis-limiter";
import { handleMediaEvent, joinMeeting, type JoinResult, type Secrets } from "../src/server/use-cases";
import type { Deps } from "../src/server/ports";

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL ?? "postgres://t:t@127.0.0.1/vc", max: 20 });
export const redis = new Redis();
export const lk = livekitMedia("http://127.0.0.1:7880", "devkey", "secretsecretsecretsecretsecretsecret");
export const deps: Deps = { store: pgStore(pool), media: lk.media, limiter: redisLimiter(redis), now: () => new Date() };

const server = http.createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  try {
    const e = await lk.parseWebhook(body, req.headers.authorization);
    if (e) { await handleMediaEvent(deps, e); await drainOutbox(pool, lk.media); }
    res.end();
  } catch (err) { console.error(err); res.statusCode = 500; res.end(); }
});
export const start = async () => { await redis.flushdb(); await new Promise<void>((r) => server.listen(4000, r)); };
export const stop = async () => { server.close(); redis.disconnect(); await pool.end(); };

let n = 0;
export const nextIp = () => `10.1.${Math.floor(++n / 250)}.${n % 250}`;
export const as = (s: Secrets) => () => s;

export const join = (code: string, s: Secrets = {}, extra: { displayName?: string; password?: string; ip?: string } = {}) =>
  joinMeeting(deps, { code, ip: extra.ip ?? nextIp(), displayName: extra.displayName ?? "Guest", password: extra.password, secrets: as(s) });

export function admitted(r: JoinResult) {
  assert.equal(r.status, "admitted", JSON.stringify(r));
  return r as Extract<JoinResult, { status: "admitted" }>;
}
export async function connect(token: string) {
  const room = new Room();
  await room.connect("ws://127.0.0.1:7880", token, { autoSubscribe: true, dynacast: false });
  return room;
}
export async function until(check: () => boolean | Promise<boolean>, ms = 8000, what = "condition") {
  const t0 = Date.now();
  while (!(await check())) { assert.ok(Date.now() - t0 < ms, `timed out waiting for ${what}`); await sleep(50); }
  return Date.now() - t0;
}
