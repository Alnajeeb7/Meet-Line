// Pure helpers for the meeting screen. No React, no SDK: unit-tested directly.
import type { ParticipantView, QualityView } from "../rtc/types";

/** Columns for n equal tiles on a wide screen. */
export const gridCols = (n: number) => (n <= 1 ? 1 : n <= 4 ? 2 : n <= 9 ? 3 : 4);
/** Phones: one column for one or two tiles, then two. */
export const gridColsPhone = (n: number) => (n <= 2 ? 1 : 2);

/**
 * Caps rendered tiles (about 16 on desktop, 4 on phones; SKILL.md section 16).
 * Screen sharers and current speakers win the limited slots. The result keeps join order so tiles never jump around.
 */
export function pickVisible(remote: ParticipantView[], cap: number): ParticipantView[] {
  if (remote.length <= cap) return remote;
  const ranked = [...remote].sort((a, b) =>
    Number(b.screenOn) - Number(a.screenOn) || Number(b.isSpeaking) - Number(a.isSpeaking) || b.lastSpokeAt - a.lastSpokeAt || a.joinedAt - b.joinedAt);
  const chosen = new Set(ranked.slice(0, Math.max(0, cap)).map((p) => p.identity));
  return remote.filter((p) => chosen.has(p.identity));
}

export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const mm = String(m).padStart(h ? 2 : 1, "0"), ss = String(sec).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** What the connection indicator says. Meaning is carried by words, never by colour alone. */
export const LEVEL_TEXT = { good: "Good", fair: "Unstable", poor: "Poor", unknown: "Checking" } as const;

/** A report people can paste into a support request. It contains no IP addresses, names, meeting codes or tokens. */
export function buildReport(q: QualityView, ctx: { e2ee: string; userAgent: string; now: Date; phase: string }): string {
  const v = (x: number | null, unit: string) => (x === null ? "n/a" : `${x} ${unit}`);
  return [
    "Meetline connection report",
    `Time (UTC): ${ctx.now.toISOString()}`,
    `Browser: ${ctx.userAgent}`,
    `Call state: ${ctx.phase}`,
    `Quality: ${LEVEL_TEXT[q.level]}`,
    `Round-trip time: ${v(q.rttMs, "ms")}`,
    `Packet loss: ${v(q.lossPct, "%")}`,
    `Jitter: ${v(q.jitterMs, "ms")}`,
    `Receive bitrate: ${v(q.kbps, "kbps")}`,
    `Connection path: ${q.candidate === "relay" ? "relayed (TURN)" : q.candidate === "unknown" ? "unknown" : "direct"} (${q.candidate})`,
    `Incoming video: ${q.resolution ?? "n/a"}`,
    `Sender limited by: ${q.limitation ?? "nothing"}`,
    `End-to-end encryption: ${ctx.e2ee}`,
  ].join("\n");
}
