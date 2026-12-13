import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { canMove, guestSeatFree, hasHostPower, isOpen, judge, type Participant, type Role } from "./domain";
import { meetingLimits, type MeetingLimits, type MeetingMode, type Plan } from "./entitlements";
import { generateMeetingCode, hashPassword, verifyPassword } from "./meeting-code";
import type { Deps } from "./ports";

const RESERVATION_MS = 60_000;
const MAX_WAITING = 50;
export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export type ErrorCode = "not_found" | "rate_limited" | "bad_password" | "forbidden" | "meeting_full";
export type JoinResult =
  | { status: "admitted"; token: string; room: string; identity: string; rejoinSecret: string;
      role: Role; displayName: string; e2ee: boolean; endsAt: Date }
  | { status: "waiting"; identity: string; room: string; rejoinSecret: string }
  | { status: "error"; error: ErrorCode };
const fail = (error: ErrorCode) => ({ status: "error", error }) as const;

export interface Secrets { hostSecret?: string; rejoinSecret?: string }
/** Cookie names embed the meeting id, which is only known after the code lookup. */
export type SecretsFor = (meetingId: string) => Secrets;

export interface JoinCommand {
  code: string; ip: string; displayName: string;
  password?: string; hostSecret?: string; rejoinSecret?: string;
  /** HTTP callers pass this instead of hostSecret/rejoinSecret. */
  secrets?: SecretsFor;
}

/** First join, waiting-room poll and rejoin are the same idempotent operation. */
export async function joinMeeting({ store, media, limiter, now }: Deps, c: JoinCommand): Promise<JoinResult> {
  if (!(await limiter.allow(`rl:any:${c.ip}`, 600, 60))) return fail("rate_limited");
  const found = await store.findByCode(c.code);
  if (!found || !isOpen(found.status)) return fail("not_found");

  const sec = c.secrets?.(found.id) ?? { hostSecret: c.hostSecret, rejoinSecret: c.rejoinSecret };
  const isHost = !!sec.hostSecret && same(sha256(sec.hostSecret), found.hostSecretHash);
  const rejoinSecret = sec.rejoinSecret ?? randomBytes(32).toString("base64url");
  const rejoinHash = sha256(rejoinSecret);
  const known = sec.rejoinSecret ? await store.findByRejoin(found.id, rejoinHash) : null;

  if (known) {
    if (!(await limiter.allow(`rl:known:${known.id}`, 60, 60))) return fail("rate_limited");
  } else if (!isHost) {
    if (!(await limiter.allow(`rl:join:${c.ip}`, 20, 60))) return fail("rate_limited");
    if (found.passwordHash) {
      const attempts = `rl:pw:${found.id}:${c.ip}`;
      if (!(await limiter.allow(attempts, 5, 600))) return fail("rate_limited");
      // Deliberately outside the row lock: scrypt is slow.
      if (!(await verifyPassword(c.password ?? "", found.passwordHash))) return fail("bad_password");
      await limiter.refund(attempts); // only failures count: many users share one IP
    }
  }

  const decision = await store.withMeetingLock(found.id, async (tx) => {
    const m = tx.meeting;
    if (!isOpen(m.status)) return fail("not_found");
    const all = await tx.participants();
    const p = all.find((x) => x.rejoinHash === rejoinHash) ?? (isHost ? all.find((x) => x.role === "host") : undefined);

    if (p && (p.state === "removed" || p.state === "denied")) return fail("forbidden");
    if (p?.state === "waiting") return { status: "waiting", p, endsAt: m.expiresAt } as const;
    if (!p && !isHost && m.locked) return fail("forbidden");

    const role: Role = isHost ? "host" : (p?.role ?? "guest");
    const wait = !p && !isHost && m.waitingRoom;
    if (wait && all.filter((x) => x.state === "waiting").length >= MAX_WAITING) return fail("meeting_full");
    if (!wait && role !== "host" && !guestSeatFree(m, all, p?.id, now())) return fail("meeting_full");

    const next: Omit<Participant, "id"> = {
      displayName: p?.displayName ?? c.displayName, role, rejoinHash,
      state: wait ? "waiting" : "admitted",
      sessionSid: p?.sessionSid ?? null, sessionAt: p?.sessionAt ?? 0,
      reservedUntil: wait ? null : new Date(now().getTime() + RESERVATION_MS),
    };
    let saved: Participant;
    if (p) { saved = { ...next, id: p.id }; await tx.save(saved); } else saved = await tx.insert(next);
    if (!wait && m.status === "created") await tx.setStatus("active");
    return { status: wait ? "waiting" : "admitted", p: saved, endsAt: tx.meeting.expiresAt } as const;
  });

  if (!decision) return fail("not_found");
  if (decision.status === "error") return decision;
  const { p, endsAt } = decision;
  if (decision.status === "waiting") return { status: "waiting", identity: p.id, room: found.id, rejoinSecret };

  // Network calls happen after commit. A concurrent "end" is caught by handleMediaEvent.
  await media.ensureRoom(found.id, found.maxParticipants);
  const token = await media.issueToken({ room: found.id, identity: p.id, displayName: p.displayName, role: p.role });
  return {
    status: "admitted", token, room: found.id, identity: p.id, rejoinSecret,
    role: p.role, displayName: p.displayName, e2ee: found.e2ee, endsAt,
  };
}

export type Action = "admit" | "deny" | "remove" | "promote" | "mute" | "end";

/** Database first, media server second (via outbox), so a failure leaves access closed. */
export async function moderate(
  { store, now }: Deps,
  c: { meetingId: string; actorSecret: string; action: Action; targetId?: string },
): Promise<"ok" | ErrorCode> {
  const result = await store.withMeetingLock(c.meetingId, async (tx): Promise<"ok" | ErrorCode> => {
    if (!isOpen(tx.meeting.status)) return "not_found";
    const all = await tx.participants();
    const actor = all.find((p) => p.rejoinHash === sha256(c.actorSecret));
    if (!actor || actor.state !== "admitted" || actor.role === "guest") return "forbidden";
    if ((c.action === "end" || c.action === "promote") && !hasHostPower(actor, all)) return "forbidden";

    if (c.action === "end") {
      await tx.setStatus("ended");
      await tx.enqueue("delete_room");
      return "ok";
    }
    const target = all.find((p) => p.id === c.targetId);
    if (!target) return "not_found";
    if (target.role === "host" || target.id === actor.id) return "forbidden";

    if (c.action === "mute") {
      if (target.state !== "admitted") return "forbidden";
      await tx.enqueue("mute_participant", target.id); // mute only: nobody can be unmuted remotely
      return "ok";
    }
    if (c.action === "promote") {
      if (target.state !== "admitted") return "forbidden";
      await tx.save({ ...target, role: "cohost" });
      await tx.enqueue("set_role", target.id); // so every client sees the new role in signed metadata
      return "ok";
    }
    const state = c.action === "admit" ? "admitted" : c.action === "deny" ? "denied" : "removed";
    if (c.action === "admit" && target.state !== "waiting") return "forbidden";
    if (!canMove(target.state, state)) return "forbidden";
    if (state === "admitted" && !guestSeatFree(tx.meeting, all, target.id, now())) return "meeting_full";
    await tx.save({ ...target, state, reservedUntil: state === "admitted" ? new Date(now().getTime() + RESERVATION_MS) : null });
    if (state === "removed") await tx.enqueue("remove_participant", target.id);
    return "ok";
  });
  return result ?? "not_found";
}

export interface MediaEvent {
  id: string; type: "participant_joined" | "participant_left";
  room: string; identity: string; sid: string; at: number;
}

/** Idempotent, and tolerant of duplicate or late webhooks. */
export async function handleMediaEvent({ store, media }: Deps, e: MediaEvent): Promise<void> {
  const handled = await store.withMeetingLock(e.room, async (tx) => {
    if (!(await tx.firstSighting(e.id))) return true;
    const p = (await tx.participants()).find((x) => x.id === e.identity) ?? null;

    if (e.type === "participant_left") {
      if (p?.state === "admitted" && p.sessionSid === e.sid)
        await tx.save({ ...p, state: "left", sessionSid: null, reservedUntil: null });
      return true;
    }
    const verdict = judge(tx.meeting, p);
    if (verdict === "close_room") await tx.enqueue("delete_room");
    else if (verdict === "evict") await tx.enqueue("remove_participant", e.identity);
    else if (p && e.at >= p.sessionAt)
      await tx.save({ ...p, state: "admitted", sessionSid: e.sid, sessionAt: e.at });
    return true;
  });
  if (!handled) await media.deleteRoom(e.room); // a room we have no record of
}

// ---------------------------------------------------------------------------------------------
// Everything below is new. HTTP-facing use cases take a Caller: the public code, the client IP
// and a resolver for the cookie secrets. They own rate limiting, like joinMeeting does.
// ---------------------------------------------------------------------------------------------

export interface Caller { code: string; ip: string; secrets: SecretsFor }
const ANY = (ip: string) => `rl:any:${ip}`;

export interface CreateCommand {
  ip: string; mode: MeetingMode; password?: string; waitingRoom: boolean; e2ee: boolean;
  /** No account system exists yet, so every meeting is created on the free plan. */
  plan?: Plan;
}
export type CreateResult =
  | { status: "created"; code: string; meetingId: string; hostSecret: string; limits: MeetingLimits }
  | { status: "error"; error: ErrorCode };

export async function createMeeting({ store, limiter }: Deps, c: CreateCommand): Promise<CreateResult> {
  if (!(await limiter.allow(ANY(c.ip), 600, 60))) return fail("rate_limited");
  if (!(await limiter.allow(`rl:create:${c.ip}`, 20, 600))) return fail("rate_limited");
  const limits = meetingLimits(c.plan ?? "free", c.mode);
  const hostSecret = randomBytes(32).toString("base64url");
  const passwordHash = c.password ? await hashPassword(c.password) : null; // slow on purpose, no lock held
  for (let attempt = 0; attempt < 5; attempt++) {
    const m = await store.createMeeting({
      code: generateMeetingCode(), hostSecretHash: sha256(hostSecret), passwordHash,
      waitingRoom: c.waitingRoom, e2ee: c.e2ee, maxParticipants: limits.maxParticipants, maxMinutes: limits.maxMinutes,
    });
    if (m) return { status: "created", code: m.code, meetingId: m.id, hostSecret, limits };
  }
  throw new Error("could not allocate a unique meeting code"); // 45-bit space: effectively unreachable
}

export type LookupResult =
  | { status: "ok"; passwordRequired: boolean; e2ee: boolean; isHost: boolean }
  | { status: "error"; error: ErrorCode };

/** What the pre-join screen may know. Unknown, ended and expired codes look identical. */
export async function lookupMeeting({ store, limiter }: Deps, c: Caller): Promise<LookupResult> {
  if (!(await limiter.allow(ANY(c.ip), 600, 60))) return fail("rate_limited");
  const m = await store.findByCode(c.code);
  if (!m || !isOpen(m.status)) return fail("not_found");
  const s = c.secrets(m.id);
  const isHost = !!s.hostSecret && same(sha256(s.hostSecret), m.hostSecretHash);
  const known = s.rejoinSecret ? await store.findByRejoin(m.id, sha256(s.rejoinSecret)) : null;
  return { status: "ok", passwordRequired: !!m.passwordHash && !isHost && !known, e2ee: m.e2ee, isHost };
}

async function authenticate({ store, limiter }: Deps, c: Caller): Promise<{ meetingId: string; actorSecret: string } | ErrorCode> {
  if (!(await limiter.allow(ANY(c.ip), 600, 60))) return "rate_limited";
  const m = await store.findByCode(c.code);
  if (!m || !isOpen(m.status)) return "not_found";
  const actorSecret = c.secrets(m.id).rejoinSecret;
  return actorSecret ? { meetingId: m.id, actorSecret } : "forbidden";
}

export async function moderateAs(deps: Deps, c: Caller & { action: Action; targetId?: string }): Promise<"ok" | ErrorCode> {
  const a = await authenticate(deps, c);
  if (typeof a === "string") return a;
  return moderate(deps, { ...a, action: c.action, targetId: c.targetId });
}

export async function updateMeeting(deps: Deps, c: Caller & { locked?: boolean; waitingRoom?: boolean }): Promise<"ok" | ErrorCode> {
  const a = await authenticate(deps, c);
  if (typeof a === "string") return a;
  const result = await deps.store.withMeetingLock(a.meetingId, async (tx): Promise<"ok" | ErrorCode> => {
    if (!isOpen(tx.meeting.status)) return "not_found";
    const all = await tx.participants();
    const actor = all.find((p) => p.rejoinHash === sha256(a.actorSecret));
    if (!actor || actor.state !== "admitted" || !hasHostPower(actor, all)) return "forbidden";
    if (c.locked !== undefined) await tx.setLocked(c.locked);
    if (c.waitingRoom !== undefined) await tx.setWaitingRoom(c.waitingRoom);
    return "ok";
  });
  return result ?? "not_found";
}

export interface RosterEntry {
  id: string; displayName: string; role: Role; state: "waiting" | "admitted"; connected: boolean;
}
export type RosterResult =
  | { status: "ok"; me: { id: string; role: Role };
      meeting: { locked: boolean; waitingRoom: boolean; e2ee: boolean; maxParticipants: number; endsAt: Date; hostPresent: boolean };
      participants: RosterEntry[] }
  | { status: "error"; error: ErrorCode };

/** For host and co-host only. Waiting guests appear here; admitted people are also in the media room. */
export async function listRoster(deps: Deps, c: Caller): Promise<RosterResult> {
  const { store, limiter } = deps;
  if (!(await limiter.allow(ANY(c.ip), 600, 60))) return fail("rate_limited");
  const m = await store.findByCode(c.code);
  if (!m || !isOpen(m.status)) return fail("not_found");
  const secret = c.secrets(m.id).rejoinSecret;
  if (!secret) return fail("forbidden");
  const all = await store.participantsOf(m.id);
  const me = all.find((p) => p.rejoinHash === sha256(secret));
  if (!me || me.state !== "admitted" || me.role === "guest") return fail("forbidden");
  return {
    status: "ok",
    me: { id: me.id, role: me.role },
    meeting: {
      locked: m.locked, waitingRoom: m.waitingRoom, e2ee: m.e2ee, maxParticipants: m.maxParticipants,
      endsAt: m.expiresAt, hostPresent: all.some((p) => p.role === "host" && p.state === "admitted"),
    },
    participants: all.filter((p) => p.state === "waiting" || p.state === "admitted").map((p) => ({
      id: p.id, displayName: p.displayName, role: p.role,
      state: p.state as "waiting" | "admitted", connected: p.sessionSid !== null,
    })),
  };
}
