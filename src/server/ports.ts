import type { Meeting, MeetingStatus, Participant, Role } from "./domain";

export type OutboxAction = "remove_participant" | "delete_room" | "mute_participant" | "set_role";

export interface NewMeeting {
  code: string; hostSecretHash: string; passwordHash: string | null;
  waitingRoom: boolean; e2ee: boolean; maxParticipants: number; maxMinutes: number;
}

/** Everything here runs in one transaction while the meeting row is locked. */
export interface Tx {
  meeting: Meeting;
  participants(): Promise<Participant[]>;
  insert(p: Omit<Participant, "id">): Promise<Participant>;
  save(p: Participant): Promise<void>;
  setStatus(s: MeetingStatus): Promise<void>;
  setLocked(locked: boolean): Promise<void>;
  setWaitingRoom(on: boolean): Promise<void>;
  enqueue(action: OutboxAction, identity?: string): Promise<void>;
  firstSighting(eventId: string): Promise<boolean>;
}
export interface Store {
  findByCode(code: string): Promise<Meeting | null>;
  findByRejoin(meetingId: string, rejoinHash: string): Promise<Participant | null>;
  /** Plain read for roster polling. Never locks the meeting row. */
  participantsOf(meetingId: string): Promise<Participant[]>;
  /** Returns null when the code is already taken, so the caller can pick another. */
  createMeeting(m: NewMeeting): Promise<Meeting | null>;
  withMeetingLock<T>(meetingId: string, fn: (tx: Tx) => Promise<T>): Promise<T | null>;
}
export interface Media {
  ensureRoom(room: string, maxParticipants: number): Promise<void>;
  issueToken(g: { room: string; identity: string; displayName: string; role: Role }): Promise<string>;
  removeParticipant(room: string, identity: string): Promise<void>;
  deleteRoom(room: string): Promise<void>;
  /** Mutes microphone tracks only. A server must never unmute someone remotely. */
  muteParticipant(room: string, identity: string): Promise<void>;
  /** Pushes the current role into signed participant metadata so every client sees it. */
  setRole(room: string, identity: string, role: Role): Promise<void>;
}
export interface Limiter {
  allow(key: string, limit: number, windowSec: number): Promise<boolean>;
  refund(key: string): Promise<void>;
}
export interface Deps { store: Store; media: Media; limiter: Limiter; now: () => Date }
