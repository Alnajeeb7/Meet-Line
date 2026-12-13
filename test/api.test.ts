/* eslint-disable @typescript-eslint/no-explicit-any -- parsed JSON fixtures in tests */
// Needs the full stack: Postgres (migrated), Redis, livekit-server (infra/livekit.dev.yaml), the web app on :3000 and the worker.
// App env: TRUSTED_IP_HEADER=x-test-ip, METRICS_TOKEN=test-metrics-token-123456. See scripts/test-stack.sh.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { AccessToken } from "livekit-server-sdk";
import { Room, RoomEvent, dispose } from "@livekit/rtc-node";

const BASE = process.env.APP_ORIGIN ?? "http://localhost:3000";
const METRICS_TOKEN = process.env.METRICS_TOKEN ?? "test-metrics-token-123456";
let ipn = 0;
const newIp = () => `10.20.${Math.floor(++ipn / 250)}.${ipn % 250}`;

/** A tiny browser: one IP, one cookie jar, same-origin requests unless told otherwise. */
class Client {
  jar = new Map<string, string>();
  constructor(public ip = newIp()) {}
  async call(method: string, path: string, body?: unknown, o: { origin?: string | null; headers?: Record<string, string> } = {}) {
    const headers: Record<string, string> = { "x-test-ip": this.ip, ...o.headers };
    if (this.jar.size) headers.cookie = [...this.jar].map(([k, v]) => `${k}=${v}`).join("; ");
    if (method !== "GET" && o.origin !== null) headers.origin = o.origin ?? BASE;
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
    for (const c of res.headers.getSetCookie()) { const [kv] = c.split(";"); const i = kv!.indexOf("="); this.jar.set(kv!.slice(0, i), kv!.slice(i + 1)); }
    const text = await res.text();
    let json: any = null; try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, json, text, headers: res.headers, setCookies: res.headers.getSetCookie() };
  }
}

after(() => dispose());

async function create(c = new Client(), body: object = {}) {
  const r = await c.call("POST", "/api/meetings", { waitingRoom: false, ...body });
  assert.equal(r.status, 201, r.text);
  return { c, code: r.json.code as string, res: r };
}
const join = (c: Client, code: string, name = "Guest", extra: object = {}) => c.call("POST", `/api/meetings/${code}/join`, { displayName: name, ...extra });

test("health: Postgres, Redis and LiveKit are all reachable", async () => {
  const r = await new Client().call("GET", "/api/health");
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { status: "ok", checks: { postgres: true, redis: true, livekit: true } });
});

test("create: the host secret exists only in an HttpOnly cookie, never in the body", async () => {
  const { res, code } = await create();
  assert.match(code, /^[a-hjkmnp-z]{3}-[a-hjkmnp-z]{4}-[a-hjkmnp-z]{3}$/);
  assert.equal(res.json.url, `${BASE}/j/${code}`);
  assert.deepEqual(res.json.limits, { maxParticipants: 8, maxMinutes: 60, maxVideoHeight: 720 });
  const cookie = res.setCookies.find((c) => c.startsWith("host_"))!;
  assert.ok(cookie, "host cookie set");
  assert.match(cookie, /HttpOnly/); assert.match(cookie, /SameSite=Lax/); assert.match(cookie, /Path=\/api/);
  const secret = cookie.split(";")[0]!.split("=")[1]!;
  assert.ok(!res.text.includes(secret), "secret must not be in the response body");
  assert.equal(res.headers.get("cache-control"), "no-store");
});

test("CSRF: state-changing calls without the exact Origin are refused", async () => {
  const c = new Client();
  for (const origin of [null, "https://evil.example", BASE + ".evil.example"]) {
    const r = await c.call("POST", "/api/meetings", {}, { origin });
    assert.equal(r.status, 403, `origin=${origin}`);
  }
  assert.equal((await c.call("POST", "/api/telemetry", { events: [] }, { origin: "https://evil.example" })).status, 403);
});

test("input validation: unknown fields, bad values, oversized and malformed bodies are 400", async () => {
  const c = new Client();
  const bad: unknown[] = [{ mode: "huge" }, { password: "abc" }, { admin: true }, { waitingRoom: "yes" }, "not json{", "x".repeat(5000)];
  for (const b of bad) assert.equal((await c.call("POST", "/api/meetings", b)).status, 400, JSON.stringify(b).slice(0, 40));
  const { code } = await create();
  for (const b of [{}, { displayName: "" }, { displayName: "   " }, { displayName: "x".repeat(41) }, { displayName: "ok", role: "host" }, { displayName: 5 }])
    assert.equal((await new Client().call("POST", `/api/meetings/${code}/join`, b)).status, 400, JSON.stringify(b));
  assert.equal((await new Client().call("POST", `/api/meetings/${code}/join`, { displayName: "ok" })).status, 200, "and a valid body is accepted");
});

test("codes: unknown, malformed, and wrongly-formatted codes all get the same 404", async () => {
  const c = new Client();
  const results = await Promise.all(["zzz-zzzz-zzz", "nonsense", "ABC-DEFG-HIJ", "../../etc/passwd"].map((code) => c.call("GET", `/api/meetings/${encodeURIComponent(code)}`)));
  for (const r of results) { assert.equal(r.status, 404); assert.equal(r.json.error.code, "not_found"); }
  assert.equal(new Set(results.map((r) => r.text)).size, 1, "identical bodies");
});

test("join: token and metadata are correct, and the display name is sanitized", async () => {
  const { c: host, code } = await create(undefined, { mode: "one_to_one" });
  const r = await join(host, code, "  Ana\u202E   Ruiz  ");
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.status, "admitted");
  assert.equal(r.json.role, "host");
  assert.equal(r.json.displayName, "Ana Ruiz", "control and bidi-override characters stripped, whitespace collapsed");
  assert.match(r.json.serverUrl, /^wss?:\/\//);
  assert.ok(r.setCookies.some((c) => c.startsWith("rejoin_")));
  const claims = JSON.parse(Buffer.from(r.json.token.split(".")[1], "base64url").toString());
  assert.equal(claims.sub, r.json.identity);
  assert.equal(claims.video.roomAdmin, undefined, "browsers never receive roomAdmin");
  assert.equal(claims.video.canUpdateOwnMetadata, false);
  const mins = (new Date(r.json.endsAt).getTime() - Date.now()) / 60_000;
  assert.ok(mins > 1430 && mins <= 1440, `1:1 meetings run up to 24 h, got ${mins} min`);
});

test("waiting room over HTTP: no token until admitted, only a moderator admits, one seat is kept for the host", async () => {
  const { c: host, code } = await create(undefined, { waitingRoom: true, mode: "one_to_one" });
  assert.equal((await join(host, code, "Host")).json.status, "admitted");
  const guest = new Client();
  const w = await join(guest, code, "Gina");
  assert.deepEqual(w.json, { status: "waiting" });
  assert.equal((await join(guest, code, "Gina")).json.status, "waiting", "polling is idempotent");

  assert.equal((await guest.call("GET", `/api/meetings/${code}/participants`)).status, 403);
  const roster = await host.call("GET", `/api/meetings/${code}/participants`);
  assert.equal(roster.status, 200);
  const waiting = roster.json.participants.find((p: any) => p.state === "waiting");
  assert.equal(waiting.displayName, "Gina");
  assert.equal(roster.json.me.role, "host");

  assert.equal((await guest.call("POST", `/api/meetings/${code}/participants/${waiting.id}/admit`)).status, 403, "cannot self-admit");
  assert.equal((await host.call("POST", `/api/meetings/${code}/participants/${waiting.id}/admit`)).status, 200);
  const g2 = await join(guest, code, "Gina");
  assert.equal(g2.json.status, "admitted");
  assert.equal(g2.json.role, "guest");
  // 1:1 means host + one guest: a second guest is refused, not queued past capacity.
  const third = new Client(); await join(third, code, "Third");
  const r3 = await host.call("GET", `/api/meetings/${code}/participants`);
  const t = r3.json.participants.find((p: any) => p.displayName === "Third");
  assert.equal((await host.call("POST", `/api/meetings/${code}/participants/${t.id}/admit`)).status, 409, "meeting_full");
});

test("password: wrong attempts are limited per IP, and spoofed X-Forwarded-For cannot dodge the limit", async () => {
  const { code } = await create(undefined, { password: "hunter22" });
  const attacker = new Client();
  const codes: number[] = [];
  for (let i = 0; i < 7; i++) {
    // One attempt per loop, each pretending to come from a different address via headers we must NOT trust.
    const r = await attacker.call("POST", `/api/meetings/${code}/join`, { displayName: "Eve", password: `guess${i}` },
      { headers: { "x-forwarded-for": `1.2.3.${i}`, "x-real-ip": `5.5.5.${i}` } });
    codes.push(r.status);
  }
  assert.equal(codes.slice(0, 5).filter((s) => s === 401).length, 5, "first five attempts are plain wrong-password");
  assert.ok(codes.slice(5).every((s) => s === 429), `attempts 6+ must be rate limited, got ${codes}`);

  const honest = new Client(); // a different IP behind the same trusted header is unaffected
  assert.equal((await join(honest, code, "Ok", { password: "wrong" })).status, 401);
  const ok = await join(honest, code, "Ok", { password: "hunter22" });
  assert.equal(ok.json.status, "admitted");
  // pre-join hint: required for strangers, not for someone already in
  assert.equal((await new Client().call("GET", `/api/meetings/${code}`)).json.passwordRequired, true);
  assert.equal((await honest.call("GET", `/api/meetings/${code}`)).json.passwordRequired, false);
});

test("authorization matrix: guests, strangers and other meetings' cookies cannot moderate", async () => {
  const A = await create(); const B = await create();
  await join(A.c, A.code, "HostA"); await join(B.c, B.code, "HostB");
  const guest = new Client(); await join(guest, A.code, "Guest");
  const victim = new Client(); await join(victim, A.code, "Victim");
  const roster = await A.c.call("GET", `/api/meetings/${A.code}/participants`);
  const vid = roster.json.participants.find((p: any) => p.displayName === "Victim").id;
  const stranger = new Client();

  const attempts = (who: Client, code = A.code) => [
    who.call("POST", `/api/meetings/${code}/participants/${vid}/remove`),
    who.call("POST", `/api/meetings/${code}/participants/${vid}/mute`),
    who.call("POST", `/api/meetings/${code}/participants/${vid}/promote`),
    who.call("POST", `/api/meetings/${code}/end`),
    who.call("PATCH", `/api/meetings/${code}`, { locked: true }),
    who.call("GET", `/api/meetings/${code}/participants`),
  ];
  for (const [label, who, code] of [["guest", guest, A.code], ["stranger", stranger, A.code], ["host of ANOTHER meeting", B.c, A.code]] as const)
    for (const r of await Promise.all(attempts(who, code))) assert.equal(r.status, 403, `${label}: ${r.text}`);

  assert.equal((await A.c.call("POST", `/api/meetings/${A.code}/participants/not-a-uuid/mute`)).status, 400);
  assert.equal((await A.c.call("POST", `/api/meetings/${A.code}/participants/${vid}/explode`)).status, 400);
  assert.equal((await A.c.call("PATCH", `/api/meetings/${A.code}`, {})).status, 400);
  assert.equal((await A.c.call("POST", `/api/meetings/${A.code}/participants/${vid}/mute`)).status, 200, "the real host still can");
});

test("lock + waiting-room switch over HTTP", async () => {
  const { c: host, code } = await create();
  await join(host, code, "Host");
  assert.equal((await host.call("PATCH", `/api/meetings/${code}`, { locked: true })).status, 200);
  const late = await join(new Client(), code, "Late");
  assert.equal(late.status, 403);
  assert.equal((await host.call("GET", `/api/meetings/${code}/participants`)).json.meeting.locked, true);
  await host.call("PATCH", `/api/meetings/${code}`, { locked: false, waitingRoom: true });
  assert.equal((await join(new Client(), code, "Later")).json.status, "waiting");
});

test("removal: refused by the API, and a replayed token is evicted by the real webhook path", async () => {
  const { c: host, code } = await create();
  await join(host, code, "Host");
  const guest = new Client();
  const g = await join(guest, code, "Gone");
  const roster = await host.call("GET", `/api/meetings/${code}/participants`);
  const gid = roster.json.participants.find((p: any) => p.displayName === "Gone").id;

  const room = new Room(); let disconnected = false;
  room.on(RoomEvent.Disconnected, () => { disconnected = true; });
  await room.connect("ws://127.0.0.1:7880", g.json.token, { autoSubscribe: false, dynacast: false });
  assert.equal((await host.call("POST", `/api/meetings/${code}/participants/${gid}/remove`)).status, 200);
  for (let i = 0; i < 200 && !disconnected; i++) await sleep(100);
  assert.ok(disconnected, "the removed participant is kicked from the media room");

  assert.equal((await join(guest, code, "Gone")).status, 403, "cannot rejoin with the same cookie");
  assert.equal((await join(new Client(), code, "Gone")).json.status, "admitted", "a different person may still join (removal is per participant)");

  const replay = new Room(); let evicted = false;
  replay.on(RoomEvent.Disconnected, () => { evicted = true; });
  await replay.connect("ws://127.0.0.1:7880", g.json.token, { autoSubscribe: false, dynacast: false }).catch(() => { evicted = true; });
  for (let i = 0; i < 200 && !evicted; i++) await sleep(100);
  assert.ok(evicted, "replaying the old token gets evicted via participant_joined -> judge() -> outbox");
  await room.disconnect().catch(() => undefined); await replay.disconnect().catch(() => undefined);
});

test("end for all: closes access, deletes the room, refuses every old credential", async () => {
  const { c: host, code } = await create();
  const h = await join(host, code, "Host");
  const guest = new Client(); const g = await join(guest, code, "Guest");
  const room = new Room(); let disconnected = false;
  room.on(RoomEvent.Disconnected, () => { disconnected = true; });
  await room.connect("ws://127.0.0.1:7880", g.json.token, { autoSubscribe: false, dynacast: false });

  assert.equal((await guest.call("POST", `/api/meetings/${code}/end`)).status, 403);
  assert.equal((await host.call("POST", `/api/meetings/${code}/end`)).status, 200);
  for (let i = 0; i < 200 && !disconnected; i++) await sleep(100);
  assert.ok(disconnected, "everyone is disconnected");
  for (const who of [host, guest, new Client()]) assert.equal((await join(who, code, "X")).status, 404);
  assert.equal((await host.call("GET", `/api/meetings/${code}`)).status, 404);
  assert.equal((await host.call("GET", `/api/meetings/${code}/participants`)).status, 404);
  const late = new Room();
  const err = await late.connect("ws://127.0.0.1:7880", h.json.token).then(() => null, (e) => e);
  assert.ok(err, "auto_create is off: a replayed token cannot recreate the room");
  await room.disconnect().catch(() => undefined);
});

test("webhook endpoint: unsigned, wrongly signed and tampered payloads are rejected; a signed one is accepted", async () => {
  const body = JSON.stringify({ event: "room_started", id: "EV_test", createdAt: Math.floor(Date.now() / 1000), room: { name: "x", sid: "RM_x" } });
  const sign = async (secret: string, payload: string) => {
    const at = new AccessToken("devkey", secret); at.sha256 = createHash("sha256").update(payload).digest("base64"); return at.toJwt();
  };
  const post = (payload: string, auth?: string) => fetch(`${BASE}/api/webhooks/livekit`, { method: "POST", body: payload, headers: { "content-type": "application/webhook+json", ...(auth ? { authorization: auth } : {}) } });
  assert.equal((await post(body)).status, 401, "no signature");
  assert.equal((await post(body, "garbage")).status, 401, "garbage signature");
  assert.equal((await post(body, await sign("wrongwrongwrongwrongwrongwrongwrong", body))).status, 401, "wrong secret");
  const good = await sign("secretsecretsecretsecretsecretsecret", body);
  assert.equal((await post(body.replace("room_started", "room_finished"), good)).status, 401, "body tampered after signing");
  assert.equal((await post(body, good)).status, 200, "correctly signed");
});

test("a signed event for a room we have no record of deletes that room (invariant 10)", async () => {
  const { RoomServiceClient } = await import("livekit-server-sdk");
  const rooms = new RoomServiceClient("http://127.0.0.1:7880", "devkey", "secretsecretsecretsecretsecretsecret");
  const rogue = "11111111-2222-3333-4444-555555555555";
  await rooms.createRoom({ name: rogue });
  const body = JSON.stringify({ event: "participant_joined", id: `EV_${Date.now()}`, createdAt: Math.floor(Date.now() / 1000), room: { name: rogue, sid: "RM_r" }, participant: { identity: "ghost", sid: "PA_ghost", kind: 0 } });
  const at = new AccessToken("devkey", "secretsecretsecretsecretsecretsecret"); at.sha256 = createHash("sha256").update(body).digest("base64");
  const r = await fetch(`${BASE}/api/webhooks/livekit`, { method: "POST", body, headers: { authorization: await at.toJwt() } });
  assert.equal(r.status, 200);
  assert.equal((await rooms.listRooms([rogue])).length, 0, "rogue room is gone");
});

test("security headers: nonce-based CSP, no framing, no referrer, permissions policy", async () => {
  const r = await fetch(`${BASE}/`);
  const csp = r.headers.get("content-security-policy")!;
  assert.match(csp, /script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
  assert.ok(!csp.includes("unsafe-eval"), "no unsafe-eval in production");
  assert.match(csp, /frame-ancestors 'none'/); assert.match(csp, /object-src 'none'/);
  assert.match(csp, /connect-src 'self' http:\/\/127\.0\.0\.1:7880 ws:\/\/127\.0\.0\.1:7880/);
  const nonce1 = /nonce-([^']+)/.exec(csp)![1];
  const nonce2 = /nonce-([^']+)/.exec((await fetch(`${BASE}/`)).headers.get("content-security-policy")!)![1];
  assert.notEqual(nonce1, nonce2, "a fresh nonce per request");
  assert.equal(r.headers.get("referrer-policy"), "no-referrer");
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.match(r.headers.get("permissions-policy")!, /camera=\(self\)/);
  assert.equal(r.headers.get("x-powered-by"), null);
});

test("metrics: hidden without the token, and reflects real activity with it", async () => {
  assert.equal((await fetch(`${BASE}/api/metrics`)).status, 401);
  assert.equal((await fetch(`${BASE}/api/metrics`, { headers: { authorization: "Bearer wrong-token-wrong-tok" } })).status, 401);
  const c = new Client();
  assert.equal((await c.call("POST", "/api/telemetry", { events: [{ type: "join", ms: 900 }, { type: "quality", rttMs: 80, lossPct: 1, jitterMs: 12, candidate: "host" }, { type: "reconnect", kind: "resume" }, { type: "failure", reason: "permission_denied" }] })).status, 200);
  assert.equal((await c.call("POST", "/api/telemetry", { events: [{ type: "join", ms: 1, name: "leaky" }] })).status, 400, "unknown fields (possible PII) are refused");
  const m = await fetch(`${BASE}/api/metrics`, { headers: { authorization: `Bearer ${METRICS_TOKEN}` } });
  const text = await m.text();
  assert.equal(m.status, 200);
  for (const needle of ['join_requests_total{result="admitted"}', "outbox_pending ", "join_to_first_audio_ms_count", 'ice_candidate_type_total{type="host"}', 'client_failures_total{reason="permission_denied"}', 'webhook_events_total'])
    assert.ok(text.includes(needle), `missing ${needle}`);
});

test("diagnostics config: signal URL is provided; TURN credentials only when TURN is configured", async () => {
  const r = await new Client().call("GET", "/api/diagnostics");
  assert.equal(r.status, 200);
  assert.equal(r.json.signalUrl, "http://127.0.0.1:7880");
  assert.equal(r.json.turn, null);
});
