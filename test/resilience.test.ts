// Fail-closed behaviour when a dependency disappears, and self-recovery when it returns.
// Needs the full stack running AND permission to stop/start local redis-server and postgres. Defaults match scripts/test-stack.sh.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const BASE = process.env.APP_ORIGIN ?? "http://localhost:3000";
const sh = (cmd: string) => execSync(cmd, { stdio: "pipe" });
const REDIS_STOP = process.env.TEST_REDIS_STOP ?? "redis-cli shutdown nosave || true";
const REDIS_START = process.env.TEST_REDIS_START ?? "redis-server --daemonize yes --port 6379 --save '' --appendonly no";
const PG_STOP = process.env.TEST_PG_STOP ?? "pg_ctlcluster 16 main stop -m fast";
const PG_START = process.env.TEST_PG_START ?? "pg_ctlcluster 16 main start";
let ip = 0;
const call = (method: string, path: string, body?: unknown) => fetch(BASE + path, {
  method, headers: { "x-test-ip": `10.77.0.${++ip}`, origin: BASE, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined,
});
async function eventually(check: () => Promise<boolean>, ms = 30_000) {
  const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await check().catch(() => false)) return; await sleep(500); } throw new Error("did not recover in time");
}
after(() => { try { sh(REDIS_START); sh(PG_START); } catch { /* already running */ } });

test("Redis down: joins and creations are refused (503), health says down, and everything recovers by itself", async () => {
  const created = await call("POST", "/api/meetings", { waitingRoom: false });
  assert.equal(created.status, 201, "precondition: the stack is healthy before the test"); const { code } = await created.json() as { code: string };

  sh(REDIS_STOP); await sleep(1500);
  try {
    const join = await call("POST", `/api/meetings/${code}/join`, { displayName: "Gabe" });
    assert.equal(join.status, 503, "a join must be refused, never allowed without rate limiting");
    assert.equal((await join.json() as { error: { code: string } }).error.code, "unavailable");
    assert.equal((await call("POST", "/api/meetings", { waitingRoom: true })).status, 503);
    const health = await call("GET", "/api/health");
    assert.equal(health.status, 503); assert.equal((await health.json() as { status: string }).status, "down");
  } finally { sh(REDIS_START); }
  await eventually(async () => (await call("GET", "/api/health")).status === 200);
  assert.equal((await call("POST", `/api/meetings/${code}/join`, { displayName: "Gabe" })).status, 200, "joins work again with no restart");
});

test("Postgres down: requests fail with 503, not a hang or a leaked stack trace, and recover when it returns", async () => {
  const created = await call("POST", "/api/meetings", { waitingRoom: false });
  const { code } = await created.json() as { code: string };
  assert.equal(created.status, 201, "precondition: the stack is healthy before the test");
  sh(PG_STOP); await sleep(1500);
  try {
    const t0 = Date.now();
    const join = await call("POST", `/api/meetings/${code}/join`, { displayName: "Gabe" });
    const text = await join.text();
    assert.equal(join.status, 503, text);
    assert.ok(Date.now() - t0 < 10_000, "fails fast instead of hanging");
    assert.ok(!/at .*\.(ts|js):\d+|postgres|ECONNREFUSED|pg_/i.test(text), "no internals leaked to the client: " + text);
    assert.equal((await call("GET", "/api/health")).status, 503);
  } finally { sh(PG_START); }
  await eventually(async () => (await call("GET", "/api/health")).status === 200, 40_000);
  assert.equal((await call("POST", `/api/meetings/${code}/join`, { displayName: "Gabe" })).status, 200);
});
