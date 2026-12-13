"use client";
import { useCallback, useEffect, useEffectEvent, useState } from "react";
import { useClientValue } from "@/lib/use-client-value";

export interface DeviceInfo { id: string; label: string }
export interface DeviceLists { mics: DeviceInfo[]; cams: DeviceInfo[]; speakers: DeviceInfo[] }
/** Choosing a speaker needs setSinkId (not in Safari, or Firefox on Android). */
export const useSinkSupported = () => useClientValue(() => "setSinkId" in HTMLMediaElement.prototype, false);

const label = (d: MediaDeviceInfo, i: number, fallback: string) => d.label || `${fallback} ${i + 1}`;
const EMPTY: DeviceLists = { mics: [], cams: [], speakers: [] };

async function readDevices(): Promise<DeviceLists | null> {
  if (!navigator.mediaDevices?.enumerateDevices) return null;
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    const pick = (kind: MediaDeviceKind, fb: string) => all.filter((d) => d.kind === kind && d.deviceId).map((d, i) => ({ id: d.deviceId, label: label(d, i, fb) }));
    return { mics: pick("audioinput", "Microphone"), cams: pick("videoinput", "Camera"), speakers: pick("audiooutput", "Speaker") };
  } catch { return null; }
}

/** Lists devices and refreshes when one is plugged in or removed. Labels appear only after permission is granted. */
export function useDeviceList(): DeviceLists & { refresh: () => void } {
  const [lists, setLists] = useState<DeviceLists>(EMPTY);
  const refresh = useCallback(() => { void readDevices().then((l) => { if (l) setLists(l); }); }, []);
  useEffect(() => {
    refresh();
    navigator.mediaDevices?.addEventListener?.("devicechange", refresh);
    return () => navigator.mediaDevices?.removeEventListener?.("devicechange", refresh);
  }, [refresh]);
  return { ...lists, refresh };
}

export type MediaProblem = { reason: "permission_denied" | "device_not_found" | "device_in_use" | "unsupported" | "other"; message: string };
export function describeMediaError(kind: "microphone" | "camera", err: unknown): MediaProblem {
  const name = (err as { name?: string })?.name ?? "";
  if (/NotAllowed|PermissionDenied|Security/i.test(name)) return { reason: "permission_denied", message: `Your browser is blocking the ${kind}. Use the lock icon in the address bar to allow it, then press Try again.` };
  if (/NotFound|Overconstrained/i.test(name)) return { reason: "device_not_found", message: `No ${kind} was found. Plug one in, or join without it.` };
  if (/NotReadable|Abort|TrackStart/i.test(name)) return { reason: "device_in_use", message: `Another app is using your ${kind}. Close it, then press Try again.` };
  return { reason: "other", message: `Your ${kind} could not be started.` };
}

export interface Preview {
  camStream: MediaStream | null; micStream: MediaStream | null;
  camProblem: MediaProblem | null; micProblem: MediaProblem | null;
  /** 0 to 1, smoothed. */
  level: number; heardSound: boolean;
  retry: () => void;
  /** Releases the camera and microphone. Call before joining, or the camera light stays on. */
  release: () => void;
}

interface Acquired { key: string; stream: MediaStream | null; problem: MediaProblem | null }

/** Opens one device. Results are tagged with the request that produced them, so stale results are simply ignored (no resetting in effects). */
function useAcquire(kind: "camera" | "microphone", on: boolean, deviceId: string, attempt: number, onGranted: () => void): { stream: MediaStream | null; problem: MediaProblem | null } {
  const [got, setGot] = useState<Acquired | null>(null);
  const key = `${kind}:${deviceId}:${attempt}`;
  const granted = useEffectEvent(onGranted);
  useEffect(() => {
    if (!on || !navigator.mediaDevices?.getUserMedia) return;
    let stop = false, opened: MediaStream | null = null;
    const constraints: MediaStreamConstraints = kind === "camera"
      ? { video: { deviceId: deviceId ? { ideal: deviceId } : undefined, width: { ideal: 1280 }, height: { ideal: 720 } } }
      : { audio: { deviceId: deviceId ? { ideal: deviceId } : undefined, echoCancellation: true, noiseSuppression: true } };
    navigator.mediaDevices.getUserMedia(constraints)
      .then((st) => { if (stop) { st.getTracks().forEach((t) => t.stop()); return; } opened = st; setGot({ key, stream: st, problem: null }); granted(); })
      .catch((e) => { if (!stop) setGot({ key, stream: null, problem: describeMediaError(kind, e) }); });
    return () => { stop = true; opened?.getTracks().forEach((t) => t.stop()); };
  }, [on, kind, deviceId, key]);
  const supported = useClientValue(() => typeof navigator.mediaDevices?.getUserMedia === "function", true);
  if (!on) return { stream: null, problem: null };
  if (!supported) return { stream: null, problem: { reason: "unsupported", message: `This browser can't access the ${kind} on an insecure page.` } };
  return got?.key === key ? got : { stream: null, problem: null };
}

/** Camera and microphone preview, acquired separately so one failure never hides the other device. */
export function usePreview({ camOn, micOn, camId, micId, onPermissionGranted }: { camOn: boolean; micOn: boolean; camId: string; micId: string; onPermissionGranted?: () => void }): Preview {
  const [attempt, setAttempt] = useState(0);
  const [released, setReleased] = useState(0);
  const [levelRaw, setLevel] = useState(0);
  const [heardSound, setHeard] = useState(false);
  const noop = () => undefined;
  const cam = useAcquire("camera", camOn, camId, attempt * 1000 + released, onPermissionGranted ?? noop);
  const mic = useAcquire("microphone", micOn, micId, attempt * 1000 + released, onPermissionGranted ?? noop);
  const micStream = mic.stream;

  // Level meter. AudioContext starts suspended until the page has had a gesture, so resume on the first one.
  useEffect(() => {
    if (!micStream) return;
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const analyser = ctx.createAnalyser(); analyser.fftSize = 512;
    ctx.createMediaStreamSource(micStream).connect(analyser);
    const resume = () => void ctx.resume();
    resume();
    window.addEventListener("pointerdown", resume, { once: true }); window.addEventListener("keydown", resume, { once: true });
    const buf = new Uint8Array(analyser.fftSize);
    let smooth = 0;
    const id = setInterval(() => {
      analyser.getByteTimeDomainData(buf);
      let sum = 0; for (const v of buf) { const x = (v - 128) / 128; sum += x * x; }
      const rms = Math.sqrt(sum / buf.length);
      smooth = Math.max(rms * 4, smooth * 0.8);
      setLevel(Math.min(1, smooth));
      if (rms > 0.02) setHeard(true);
    }, 80);
    return () => { clearInterval(id); window.removeEventListener("pointerdown", resume); window.removeEventListener("keydown", resume); void ctx.close(); };
  }, [micStream]);

  return {
    camStream: cam.stream, micStream, camProblem: cam.problem, micProblem: mic.problem,
    level: micStream ? levelRaw : 0, heardSound,
    retry: () => setAttempt((a) => a + 1),
    // Changing the request key closes the current streams (the effects' cleanup stops every track).
    release: () => setReleased((r) => r + 1),
  };
}
