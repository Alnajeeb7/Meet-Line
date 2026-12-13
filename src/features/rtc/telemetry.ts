"use client";
import { useCallback, useEffect, useRef } from "react";
import { api } from "@/lib/api";
import type { TelemetryEvent } from "./types";

/** Batches anonymous quality events (no names, codes or IPs) and sends them shortly after, and when the page closes. */
export function useTelemetry(): (e: TelemetryEvent) => void {
  const queue = useRef<TelemetryEvent[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(() => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const events = queue.current.splice(0, 20);
    if (events.length) void api.telemetry(events);
  }, []);
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === "hidden") flush(); };
    document.addEventListener("visibilitychange", onHide);
    return () => { document.removeEventListener("visibilitychange", onHide); flush(); };
  }, [flush]);
  return useCallback((e: TelemetryEvent) => {
    queue.current.push(e);
    if (queue.current.length >= 20) flush(); else timer.current ??= setTimeout(flush, 2000);
  }, [flush]);
}
