// Pure functions: no browser or livekit imports, so they are unit-tested directly.

export interface InboundSample { timestamp: number; bytes: number; received: number; lost: number }
export type Level = "good" | "fair" | "poor";
export interface Quality { kbps: number; lossPct: number; level: Level }

/** Counters are cumulative, so quality is always computed from two samples. (SKILL.md section 10.) */
export function assess(prev: InboundSample, next: InboundSample, rttMs: number): Quality | null {
  const dt = next.timestamp - prev.timestamp;
  const bytes = next.bytes - prev.bytes;
  if (dt <= 0 || bytes < 0) return null; // reset after reconnect
  const lost = Math.max(0, next.lost - prev.lost);
  const total = lost + Math.max(0, next.received - prev.received);
  const lossPct = total === 0 ? 0 : (lost / total) * 100;
  const level: Level = lossPct > 8 || rttMs > 400 ? "poor" : lossPct > 2 || rttMs > 200 ? "fair" : "good";
  return { kbps: (bytes * 8) / dt, lossPct, level };
}

/** Changes the shown level only after consecutive samples agree, so the indicator does not flicker. */
export class LevelSmoother {
  private shown: Level = "good";
  private pending: Level | null = null;
  private count = 0;
  push(level: Level): Level {
    if (level === this.shown) { this.pending = null; this.count = 0; return this.shown; }
    if (level === this.pending) this.count++; else { this.pending = level; this.count = 1; }
    if (this.count >= (level === "poor" ? 2 : 3)) { this.shown = level; this.pending = null; this.count = 0; }
    return this.shown;
  }
}

export type CandidateType = "host" | "srflx" | "prflx" | "relay" | "unknown";
export interface ParsedStats {
  inbound: Array<InboundSample & { kind: string; id: string }>;
  rttMs: number | null;
  jitterMs: number | null;
  candidate: CandidateType;
  inboundVideo: { width: number; height: number; fps: number | null } | null;
  outbound: { limitation: "cpu" | "bandwidth" | null; width: number | null; height: number | null } | null;
}

type Stat = Record<string, unknown> & { type?: string; id?: string };
const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Reads what we need from the objects inside an RTCStatsReport (pass `[...report.values()]`). */
export function parseStats(stats: Iterable<Stat>, now: number): ParsedStats {
  const all = [...stats];
  const byId = new Map(all.map((s) => [String(s.id), s]));
  const out: ParsedStats = { inbound: [], rttMs: null, jitterMs: null, candidate: "unknown", inboundVideo: null, outbound: null };

  for (const s of all) {
    if (s.type === "inbound-rtp") {
      const kind = String(s.kind ?? s.mediaType ?? "");
      out.inbound.push({ id: String(s.id), kind, timestamp: now, bytes: n(s.bytesReceived) ?? 0, received: n(s.packetsReceived) ?? 0, lost: Math.max(0, n(s.packetsLost) ?? 0) });
      const j = n(s.jitter);
      if (j !== null) out.jitterMs = Math.max(out.jitterMs ?? 0, j * 1000);
      const w = n(s.frameWidth), h = n(s.frameHeight);
      if (kind === "video" && w && h && (!out.inboundVideo || w * h > out.inboundVideo.width * out.inboundVideo.height))
        out.inboundVideo = { width: w, height: h, fps: n(s.framesPerSecond) };
    } else if (s.type === "outbound-rtp" && String(s.kind ?? s.mediaType) === "video") {
      const r = s.qualityLimitationReason;
      out.outbound = { limitation: r === "cpu" || r === "bandwidth" ? r : null, width: n(s.frameWidth), height: n(s.frameHeight) };
    }
  }

  // The selected candidate pair carries the round-trip time and tells us whether media is relayed.
  const transport = all.find((s) => s.type === "transport" && s.selectedCandidatePairId);
  const pair = (transport && byId.get(String(transport.selectedCandidatePairId))) ??
    all.find((s) => s.type === "candidate-pair" && (s.selected === true || (s.nominated === true && s.state === "succeeded")));
  if (pair) {
    const rtt = n(pair.currentRoundTripTime);
    if (rtt !== null) out.rttMs = rtt * 1000;
    const local = byId.get(String(pair.localCandidateId));
    const t = local?.candidateType;
    if (t === "host" || t === "srflx" || t === "prflx" || t === "relay") out.candidate = t;
  }
  if (out.rttMs === null) {
    const r = all.find((s) => s.type === "remote-inbound-rtp" && n(s.roundTripTime) !== null);
    if (r) out.rttMs = (n(r.roundTripTime) as number) * 1000;
  }
  return out;
}

export const QUALITY_LABEL: Record<Level | "unknown", string> = {
  good: "Good connection", fair: "Connection is unstable", poor: "Poor connection", unknown: "Checking connection",
};
