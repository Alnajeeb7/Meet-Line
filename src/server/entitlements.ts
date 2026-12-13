// The ONLY place plan limits are decided (SKILL.md section 13). Pure: no I/O.
// Security features (waiting room, password, E2EE, host controls) are never paywalled.
export type Plan = "free" | "premium";
export type MeetingMode = "one_to_one" | "group";

export interface Entitlements {
  maxGroupSize: number;
  groupMinutes: number;
  oneToOneMinutes: number;
  /** 720 for free. 2160 (4K) where the device supports it. */
  maxVideoHeight: 720 | 2160;
  canRecord: boolean;
}

const TABLE: Record<Plan, Entitlements> = {
  free: { maxGroupSize: 8, groupMinutes: 60, oneToOneMinutes: 24 * 60, maxVideoHeight: 720, canRecord: false },
  premium: { maxGroupSize: 50, groupMinutes: 24 * 60, oneToOneMinutes: 24 * 60, maxVideoHeight: 2160, canRecord: true },
};

export const entitlements = (plan: Plan): Entitlements => TABLE[plan];

export interface MeetingLimits { maxParticipants: number; maxMinutes: number; maxVideoHeight: 720 | 2160 }

export function meetingLimits(plan: Plan, mode: MeetingMode): MeetingLimits {
  const e = entitlements(plan);
  return mode === "one_to_one"
    ? { maxParticipants: 2, maxMinutes: e.oneToOneMinutes, maxVideoHeight: e.maxVideoHeight }
    : { maxParticipants: e.maxGroupSize, maxMinutes: e.groupMinutes, maxVideoHeight: e.maxVideoHeight };
}

/** Clients warn this long before a limit ends the meeting. */
export const WARN_BEFORE_LIMIT_MS = 5 * 60_000;
