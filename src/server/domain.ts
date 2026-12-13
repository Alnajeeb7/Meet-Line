// Pure rules: no I/O, no framework imports.
export type MeetingStatus = "created" | "active" | "ended" | "expired";
export type ParticipantState = "waiting" | "admitted" | "denied" | "removed" | "left";
export type Role = "host" | "cohost" | "guest";

export interface Meeting {
  id: string; code: string; status: MeetingStatus;
  hostSecretHash: string; passwordHash: string | null;
  waitingRoom: boolean; locked: boolean; maxParticipants: number;
  e2ee: boolean; expiresAt: Date; // expiresAt: unused expiry, or the plan time limit once the meeting is active
}
export interface Participant {
  id: string; displayName: string; role: Role; state: ParticipantState;
  rejoinHash: string; sessionSid: string | null; sessionAt: number; reservedUntil: Date | null;
}

// "left" is reachable only from "admitted", so leaving can never skip the waiting room.
const NEXT: Record<ParticipantState, readonly ParticipantState[]> = {
  waiting: ["admitted", "denied", "removed"],
  admitted: ["left", "removed"],
  left: ["admitted", "removed"],
  denied: [],
  removed: [],
};
export const canMove = (from: ParticipantState, to: ParticipantState) => NEXT[from].includes(to);
export const isOpen = (s: MeetingStatus) => s === "created" || s === "active";

export type Verdict = "allow" | "evict" | "close_room";

/** Allow-list check for anyone who actually shows up in a media room. */
export function judge(m: Meeting, p: Participant | null): Verdict {
  if (!isOpen(m.status)) return "close_room";
  return p && (p.state === "admitted" || p.state === "left") ? "allow" : "evict";
}

export const holdsSeat = (p: Participant, now: Date) =>
  p.state === "admitted" && (p.sessionSid !== null || (p.reservedUntil?.getTime() ?? 0) > now.getTime());

/** One seat is always kept for the host. */
export const guestSeatFree = (m: Meeting, all: Participant[], selfId: string | undefined, now: Date) =>
  all.filter((p) => p.id !== selfId && p.role !== "host" && holdsSeat(p, now)).length < m.maxParticipants - 1;

/**
 * The host moderates. If no host is currently admitted, a co-host takes over
 * (SKILL.md section 4: "if the host leaves, a co-host takes over").
 */
export const hasHostPower = (actor: Participant, all: Participant[]) =>
  actor.role === "host" ||
  (actor.role === "cohost" && !all.some((p) => p.role === "host" && p.state === "admitted"));
