"use client";
import { useSyncExternalStore } from "react";

const noop = () => () => undefined;
/** A value that only the browser knows (feature detection). Server and hydration render `server`; the client then re-renders with the real value. */
export function useClientValue<T extends string | number | boolean | null>(get: () => T, server: T): T {
  return useSyncExternalStore(noop, get, () => server);
}
