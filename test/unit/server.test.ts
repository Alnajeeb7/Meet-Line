import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomInt } from "node:crypto";
import { UNATTRIBUTED, normalizeIp, pickClientIp } from "../../src/server/client-ip";
import { entitlements, meetingLimits } from "../../src/server/entitlements";
import { turnCredentials } from "../../src/server/ice";
import { parseConfig } from "../../src/server/config";
import { CODE_PATTERN, generateMeetingCode } from "../../src/server/meeting-code";
import { CODE_RE, newE2eeKey, parseInvite } from "../../src/lib/invite";
import { render, observe, inc } from "../../src/server/metrics";

const hdr = (h: Record<string, string>) => (n: string) => h[n] ?? null;

test("client IP: with no trusted header, client-supplied headers are ignored completely", () => {
  assert.equal(pickClientIp(hdr({ "x-forwarded-for": "1.2.3.4", "x-real-ip": "5.6.7.8" }), { hops: 1 }), UNATTRIBUTED);
});
test("client IP: single-value trusted header", () => {
  assert.equal(pickClientIp(hdr({ "cf-connecting-ip": "203.0.113.9" }), { header: "cf-connecting-ip", hops: 1 }), "203.0.113.9");
  assert.equal(pickClientIp(hdr({}), { header: "cf-connecting-ip", hops: 1 }), UNATTRIBUTED, "header missing");
});
test("client IP: list headers use the Nth entry from the right, so a forged left side is ignored", () => {
  const xff = "6.6.6.6, 7.7.7.7, 203.0.113.9, 10.0.0.2";
  assert.equal(pickClientIp(hdr({ "x-forwarded-for": xff }), { header: "x-forwarded-for", hops: 1 }), "10.0.0.2");
  assert.equal(pickClientIp(hdr({ "x-forwarded-for": xff }), { header: "x-forwarded-for", hops: 2 }), "203.0.113.9");
  assert.equal(pickClientIp(hdr({ "x-forwarded-for": "1.1.1.1" }), { header: "x-forwarded-for", hops: 3 }), UNATTRIBUTED, "fewer entries than trusted hops");
});
test("client IP: garbage becomes the shared bucket, never a fresh key an attacker can vary", () => {
  for (const bad of ["", "not-an-ip", "999.1.1.1", "1.2.3.4:80x", "' OR 1=1 --"]) assert.equal(pickClientIp(hdr({ h: bad }), { header: "h", hops: 1 }), UNATTRIBUTED, bad);
});
test("client IP: IPv6 is keyed by /64, and IPv4-mapped addresses are treated as IPv4", () => {
  assert.equal(normalizeIp("2001:db8:1:2:aaaa:bbbb:cccc:dddd"), "2001:db8:1:2::/64");
  assert.equal(normalizeIp("2001:db8:1:2:1::1"), normalizeIp("2001:DB8:1:2:ffff::2"), "same /64, same key");
  assert.equal(normalizeIp("2001:db8::1"), "2001:db8:0:0::/64");
  assert.notEqual(normalizeIp("2001:db8:1:2::1"), normalizeIp("2001:db8:1:3::1"));
  assert.equal(normalizeIp("::ffff:203.0.113.9"), "203.0.113.9");
  assert.equal(normalizeIp("[2001:db8::1]"), "2001:db8:0:0::/64");
  assert.equal(normalizeIp("fe80::1%eth0"), "fe80:0:0:0::/64");
});

test("entitlements: the free and premium tables match the product spec", () => {
  assert.deepEqual(entitlements("free"), { maxGroupSize: 8, groupMinutes: 60, oneToOneMinutes: 1440, maxVideoHeight: 720, canRecord: false });
  assert.equal(entitlements("premium").maxGroupSize, 50); assert.equal(entitlements("premium").groupMinutes, 1440);
  assert.deepEqual(meetingLimits("free", "one_to_one"), { maxParticipants: 2, maxMinutes: 1440, maxVideoHeight: 720 });
  assert.deepEqual(meetingLimits("free", "group"), { maxParticipants: 8, maxMinutes: 60, maxVideoHeight: 720 });
});

test("TURN credentials: expiring username, HMAC-SHA1 credential, deterministic for a fixed clock", () => {
  const now = Date.UTC(2026, 11, 9, 12, 0, 0);
  const c = turnCredentials("s3cret-s3cret-s3cret", 300, now, "diag");
  assert.equal(c.username, `${Math.floor(now / 1000) + 300}:diag`);
  assert.equal(c.credential, createHmac("sha1", "s3cret-s3cret-s3cret").update(c.username).digest("base64"));
  assert.notEqual(turnCredentials("other-secret-other-secret", 300, now).credential, c.credential);
});

const GOOD = { DATABASE_URL: "postgres://u:p@h/db", REDIS_URL: "redis://h", LIVEKIT_URL: "wss://lk.example.com", LIVEKIT_API_KEY: "k", LIVEKIT_API_SECRET: "x".repeat(32), APP_ORIGIN: "https://meet.example.com/" };
test("config: valid environment parses, URLs are derived, origin is normalized", () => {
  const c = parseConfig({ ...GOOD, TRUSTED_IP_HEADER: "cf-connecting-ip" }, "production");
  assert.equal(c.APP_ORIGIN, "https://meet.example.com");
  assert.equal(c.livekitHttpUrl, "https://lk.example.com"); assert.equal(c.livekitPublicWsUrl, "wss://lk.example.com");
  const d = parseConfig({ ...GOOD, LIVEKIT_URL: "ws://127.0.0.1:7880/", LIVEKIT_PUBLIC_URL: "https://pub.example.com" }, "development");
  assert.equal(d.livekitHttpUrl, "http://127.0.0.1:7880"); assert.equal(d.livekitPublicWsUrl, "wss://pub.example.com");
});
test("config: production refuses to start without a trusted IP header unless explicitly told otherwise", () => {
  assert.throws(() => parseConfig(GOOD, "production"), /TRUSTED_IP_HEADER/);
  assert.doesNotThrow(() => parseConfig({ ...GOOD, INSECURE_SHARED_IP_BUCKET: "true" }, "production"));
  assert.doesNotThrow(() => parseConfig(GOOD, "development"));
});
test("config: every problem is reported together, and a short LiveKit secret is rejected", () => {
  assert.throws(() => parseConfig({ ...GOOD, LIVEKIT_API_SECRET: "short", APP_ORIGIN: "nope", REDIS_URL: "" }, "development"),
    (e: Error) => /LIVEKIT_API_SECRET/.test(e.message) && /APP_ORIGIN/.test(e.message) && /REDIS_URL/.test(e.message));
});

test("meeting codes: client and server patterns agree on generated and mutated codes", () => {
  for (let i = 0; i < 500; i++) {
    const code = generateMeetingCode();
    assert.ok(CODE_PATTERN.test(code) && CODE_RE.test(code), code);
    const bad = code.slice(0, 4) + "ilo"[randomInt(3)] + code.slice(5);
    assert.equal(CODE_PATTERN.test(bad), CODE_RE.test(bad)); assert.ok(!CODE_RE.test(bad));
  }
});
test("invite parsing: codes, links, keys and rubbish", () => {
  const code = "abc-defg-hjk";
  assert.deepEqual(parseInvite(code), { code });
  assert.deepEqual(parseInvite("  ABC DEFG HJK "), { code }, "case and spacing are forgiven");
  assert.deepEqual(parseInvite("abcdefghjk"), { code }, "dashes are optional");
  assert.deepEqual(parseInvite(`https://meet.example.com/j/${code}`), { code });
  assert.deepEqual(parseInvite(`https://meet.example.com/j/${code}/#k=AbC_-123`), { code, key: "AbC_-123" });
  assert.deepEqual(parseInvite(`meet.example.com/j/${code}#k=zz`), { code, key: "zz" }, "scheme is optional");
  for (const bad of ["", "   ", "hello", "abc-defg-hil", "https://evil.example/j/not-a-code", `https://x.example/other/${code}`, "javascript:alert(1)", "abc-defg-hjk-extra"])
    assert.equal(parseInvite(bad), null, JSON.stringify(bad));
});
test("E2EE key: 256 random bits, URL-safe, different every time", () => {
  const a = newE2eeKey(), b = newE2eeKey();
  assert.match(a, /^[A-Za-z0-9_-]{43}$/); assert.notEqual(a, b);
});

test("metrics: counters and histograms render in Prometheus text, and label values are sanitized", () => {
  inc("t_total", { result: 'we"ird\nvalue' }); inc("t_total", { result: 'we"ird\nvalue' }, 2);
  observe("t_ms", 120, [100, 250]); observe("t_ms", 50, [100, 250]);
  const out = render({ g: 7 });
  assert.match(out, /t_total\{result="we_ird_value"\} 3/);
  assert.match(out, /t_ms_bucket\{le="100"\} 1/); assert.match(out, /t_ms_bucket\{le="250"\} 2/);
  assert.match(out, /t_ms_count 2/); assert.match(out, /^g 7$/m);
});
