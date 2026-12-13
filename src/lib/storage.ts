"use client";
import { useCallback, useSyncExternalStore } from "react";

export type Quality = "auto" | "360" | "720";
export type Theme = "system" | "dark" | "light";
export interface Prefs {
  name: string; micId: string; camId: string; speakerId: string;
  quality: Quality; theme: Theme; defaultWaitingRoom: boolean;
}
export const DEFAULT_PREFS: Prefs = { name: "", micId: "", camId: "", speakerId: "", quality: "auto", theme: "system", defaultWaitingRoom: true };

const KEY = "vc.prefs";
const EVENT = "vc:prefs";
let cacheRaw: string | null | undefined;
let cacheVal: Prefs = DEFAULT_PREFS;

function read(): Prefs {
  let raw: string | null = null;
  try { raw = localStorage.getItem(KEY); } catch { /* storage blocked: defaults */ }
  if (raw === cacheRaw) return cacheVal; // same reference until it really changes, or useSyncExternalStore loops
  cacheRaw = raw;
  try { cacheVal = { ...DEFAULT_PREFS, ...(raw ? JSON.parse(raw) : {}) }; } catch { cacheVal = DEFAULT_PREFS; }
  return cacheVal;
}
function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb); window.addEventListener("storage", cb);
  return () => { window.removeEventListener(EVENT, cb); window.removeEventListener("storage", cb); };
}
export function applyTheme(theme: Theme) {
  const dark = typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;
  const resolved = theme === "system" ? (dark ? "dark" : "light") : theme;
  document.documentElement.dataset.theme = resolved;
}
export function usePrefs(): [Prefs, (patch: Partial<Prefs>) => void] {
  const prefs = useSyncExternalStore(subscribe, read, () => DEFAULT_PREFS);
  const update = useCallback((patch: Partial<Prefs>) => {
    const next = { ...read(), ...patch };
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* ignore */ }
    cacheRaw = undefined;
    if (patch.theme) applyTheme(patch.theme);
    window.dispatchEvent(new Event(EVENT));
  }, []);
  return [prefs, update];
}
