import test from "node:test";
import assert from "node:assert/strict";
import { buildReport, formatDuration, gridCols, gridColsPhone, pickVisible } from "../../src/features/meeting/layout";
import type { ParticipantView, QualityView } from "../../src/features/rtc/types";

const p = (id: string, o: Partial<ParticipantView> = {}): ParticipantView => ({
  identity: id, name: id, role: "guest", isLocal: false, isSpeaking: false, lastSpokeAt: 0, joinedAt: Number(id.replace(/\D/g, "")) || 0,
  micOn: true, cameraOn: true, screenOn: false, tracks: [], ...o,
});

test("grid columns grow with the number of tiles; phones use fewer columns", () => {
  assert.deepEqual([1, 2, 4, 5, 9, 10, 16].map(gridCols), [1, 2, 2, 3, 3, 4, 4]);
  assert.deepEqual([1, 2, 3, 8].map(gridColsPhone), [1, 1, 2, 2]);
});

test("pickVisible: under the cap everyone is shown, in join order", () => {
  const all = [p("p1"), p("p2"), p("p3")];
  assert.deepEqual(pickVisible(all, 5).map((x) => x.identity), ["p1", "p2", "p3"]);
});
test("pickVisible: over the cap, screen sharers then speakers win the slots, and join order is kept", () => {
  const all = Array.from({ length: 10 }, (_, i) => p(`p${i + 1}`));
  all[8] = p("p9", { isSpeaking: true, lastSpokeAt: 50 });
  all[9] = p("p10", { screenOn: true });
  all[6] = p("p7", { lastSpokeAt: 10 });
  const shown = pickVisible(all, 3).map((x) => x.identity);
  assert.deepEqual(shown, ["p7", "p9", "p10"], "sharer, current speaker, most recent speaker; ordered by join, not by rank");
  assert.equal(pickVisible(all, 0).length, 0);
});
test("pickVisible: never returns more than the cap, never duplicates", () => {
  const all = Array.from({ length: 40 }, (_, i) => p(`p${i + 1}`, { isSpeaking: i % 3 === 0, lastSpokeAt: i }));
  for (const cap of [1, 3, 15]) { const s = pickVisible(all, cap); assert.equal(s.length, cap); assert.equal(new Set(s.map((x) => x.identity)).size, cap); }
});

test("formatDuration", () => {
  assert.deepEqual([0, 5_000, 65_000, 599_000, 3_600_000, 3_725_000, -5].map(formatDuration), ["0:00", "0:05", "1:05", "9:59", "1:00:00", "1:02:05", "0:00"]);
});

test("the connection report has the numbers support needs and nothing identifying", () => {
  const q: QualityView = { level: "fair", rttMs: 240, lossPct: 3.2, jitterMs: 18, kbps: 850, candidate: "relay", resolution: "640×360", limitation: "bandwidth" };
  const r = buildReport(q, { e2ee: "on", userAgent: "TestBrowser/1.0", now: new Date("2026-12-10T10:00:00Z"), phase: "live" });
  for (const needle of ["Unstable", "240 ms", "3.2 %", "relayed (TURN)", "640×360", "bandwidth", "End-to-end encryption: on", "2026-12-10T10:00:00.000Z"]) assert.ok(r.includes(needle), needle);
  assert.ok(!/\b\d{1,3}(\.\d{1,3}){3}\b/.test(r.replace("TestBrowser/1.0", "")), "no IPv4 address");
  assert.ok(!/[a-hjkmnp-z]{3}-[a-hjkmnp-z]{4}-[a-hjkmnp-z]{3}/.test(r), "no meeting code");
  assert.ok(buildReport({ ...q, rttMs: null, lossPct: null, limitation: null }, { e2ee: "off", userAgent: "x", now: new Date(), phase: "live" }).includes("Round-trip time: n/a"));
});
