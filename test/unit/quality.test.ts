import test from "node:test";
import assert from "node:assert/strict";
import { LevelSmoother, assess, parseStats, type InboundSample } from "../../src/features/rtc/quality";

const s = (timestamp: number, bytes: number, received: number, lost: number): InboundSample => ({ timestamp, bytes, received, lost });

test("assess: bitrate and loss come from the difference of two cumulative samples", () => {
  const q = assess(s(0, 0, 0, 0), s(1000, 125_000, 100, 0), 50)!;
  assert.equal(q.kbps, 1000); // 125 000 bytes in 1 s = 1 Mbit/s
  assert.equal(q.lossPct, 0); assert.equal(q.level, "good");
});
test("assess: thresholds for fair and poor, by loss and by RTT", () => {
  const at = (lost: number, rtt: number) => assess(s(0, 0, 0, 0), s(1000, 1000, 100 - lost, lost), rtt)!.level;
  assert.equal(at(2, 50), "good", "2% is not above the fair threshold");
  assert.equal(at(3, 50), "fair"); assert.equal(at(9, 50), "poor");
  assert.equal(at(0, 201), "fair"); assert.equal(at(0, 401), "poor"); assert.equal(at(0, 200), "good");
});
test("assess: a counter reset after reconnect or a zero interval yields null, never a nonsense value", () => {
  assert.equal(assess(s(0, 5000, 50, 1), s(1000, 100, 5, 0), 10), null);
  assert.equal(assess(s(1000, 0, 0, 0), s(1000, 10, 1, 0), 10), null);
  assert.equal(assess(s(2000, 0, 0, 0), s(1000, 10, 1, 0), 10), null);
});
test("assess: negative loss deltas are clamped, and no packets means no loss", () => {
  assert.equal(assess(s(0, 0, 10, 5), s(1000, 0, 10, 3), 10)!.lossPct, 0);
});

test("smoother: one bad sample does not flip the indicator; three do; poor needs only two; recovery needs three", () => {
  const sm = new LevelSmoother();
  assert.equal(sm.push("fair"), "good");
  assert.equal(sm.push("good"), "good", "an interruption resets the count");
  assert.equal(sm.push("fair"), "good"); assert.equal(sm.push("fair"), "good"); assert.equal(sm.push("fair"), "fair");
  assert.equal(sm.push("poor"), "fair"); assert.equal(sm.push("poor"), "poor");
  assert.equal(sm.push("good"), "poor"); assert.equal(sm.push("good"), "poor"); assert.equal(sm.push("good"), "good");
});

const chromeStats = [
  { id: "T1", type: "transport", selectedCandidatePairId: "CP1" },
  { id: "CP1", type: "candidate-pair", currentRoundTripTime: 0.045, nominated: true, state: "succeeded", localCandidateId: "LC1" },
  { id: "LC1", type: "local-candidate", candidateType: "relay" },
  { id: "IA", type: "inbound-rtp", kind: "audio", bytesReceived: 4000, packetsReceived: 200, packetsLost: 4, jitter: 0.012 },
  { id: "IV", type: "inbound-rtp", kind: "video", bytesReceived: 90000, packetsReceived: 90, packetsLost: 0, jitter: 0.02, frameWidth: 1280, frameHeight: 720, framesPerSecond: 30 },
  { id: "OV", type: "outbound-rtp", kind: "video", qualityLimitationReason: "cpu", frameWidth: 640, frameHeight: 360 },
];
test("parseStats: Chrome-style report gives RTT, relay candidate, jitter, resolution and the sender's limitation", () => {
  const p = parseStats(chromeStats, 1234);
  assert.equal(p.rttMs, 45); assert.equal(p.candidate, "relay");
  assert.equal(p.jitterMs, 20, "the worst jitter across streams, in ms");
  assert.deepEqual(p.inboundVideo, { width: 1280, height: 720, fps: 30 });
  assert.equal(p.outbound?.limitation, "cpu");
  assert.deepEqual(p.inbound.map((i) => [i.kind, i.bytes, i.lost, i.timestamp]), [["audio", 4000, 4, 1234], ["video", 90000, 0, 1234]]);
});
test("parseStats: Firefox-style (no transport object) and RTT fallback from remote-inbound-rtp", () => {
  const ff = parseStats([{ id: "CP", type: "candidate-pair", selected: true, currentRoundTripTime: 0.1, localCandidateId: "L" }, { id: "L", type: "local-candidate", candidateType: "srflx" }], 0);
  assert.equal(ff.rttMs, 100); assert.equal(ff.candidate, "srflx");
  const fb = parseStats([{ id: "R", type: "remote-inbound-rtp", roundTripTime: 0.2 }], 0);
  assert.equal(fb.rttMs, 200); assert.equal(fb.candidate, "unknown");
});
test("parseStats: missing or malformed fields never throw", () => {
  const p = parseStats([{ id: "x", type: "inbound-rtp" }, { id: "y", type: "candidate-pair", currentRoundTripTime: "oops" }, { type: "weird" }], 0);
  assert.equal(p.rttMs, null); assert.equal(p.inbound[0]?.bytes, 0);
  assert.equal(parseStats([], 0).candidate, "unknown");
});
