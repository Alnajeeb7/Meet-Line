"use client";
import { useSyncExternalStore } from "react";
import { EMPTY_SNAPSHOT } from "./session";
import type { RtcSession, SessionSnapshot } from "./types";

const noop = () => () => undefined;
/** The snapshot is replaced only when something changed, so this never loops. */
export function useSessionSnapshot(session: RtcSession | null): SessionSnapshot {
  return useSyncExternalStore(session ? session.subscribe : noop, session ? session.snapshot : () => EMPTY_SNAPSHOT, () => EMPTY_SNAPSHOT);
}
