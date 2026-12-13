"use client";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Camera, CameraOff, Lock, Mic, MicOff, ShieldCheck, TriangleAlert } from "lucide-react";
import { Alert, Badge, Button, Field, Input, Select, Spinner, cx } from "@/components/ui";
import { usePrefs } from "@/lib/storage";
import { parseInvite } from "@/lib/invite";
import type { Lookup } from "@/lib/api";
import { useDeviceList, usePreview, useSinkSupported, type MediaProblem } from "./use-devices";

export interface JoinChoice { name: string; password: string; mic: boolean; camera: boolean; micId: string; camId: string; speakerId: string }

function Problem({ p, onRetry }: { p: MediaProblem; onRetry: () => void }) {
  return (
    <Alert tone="warn" className="flex flex-col gap-2">
      <span className="flex items-start gap-2"><TriangleAlert size={18} aria-hidden className="mt-0.5 shrink-0" /><span>{p.message}</span></span>
      {p.reason !== "device_not_found" && p.reason !== "unsupported" && <Button variant="secondary" onClick={onRetry} className="self-start">Try again</Button>}
    </Alert>
  );
}

export function Prejoin({ code, info, error, busy, e2eeKey, onKey, onJoin }: {
  code: string; info: Lookup; error: string | null; busy: boolean; e2eeKey: string | null; onKey: (k: string) => void; onJoin: (c: JoinChoice) => void;
}) {
  const [prefs, setPrefs] = usePrefs();
  const [nameDraft, setName] = useState<string | null>(null); // null = "use the saved name"
  const name = nameDraft ?? prefs.name;
  const [password, setPassword] = useState("");
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [nameError, setNameError] = useState<string | null>(null);
  const [keyInput, setKeyInput] = useState("");
  const [keyError, setKeyError] = useState<string | null>(null);
  const sink = useSinkSupported();
  const devices = useDeviceList();
  const preview = usePreview({ camOn, micOn, camId: prefs.camId, micId: prefs.micId, onPermissionGranted: devices.refresh });
  const video = useRef<HTMLVideoElement>(null);
  // submit() released the camera; after a failed join (wrong password, full) the preview must come back.
  const restart = useEffectEvent(() => preview.retry());
  useEffect(() => { if (error) restart(); }, [error]);

  useEffect(() => { if (video.current) video.current.srcObject = preview.camStream; }, [preview.camStream]);

  const needsKey = info.e2ee && !e2eeKey;
  const initials = (name.trim()[0] ?? "?").toUpperCase();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const n = name.trim();
    if (!n) { setNameError("Enter the name others will see."); return; }
    setNameError(null);
    preview.release(); // never leave the camera light on while connecting
    setPrefs({ name: n });
    onJoin({ name: n, password, mic: micOn, camera: camOn, micId: prefs.micId, camId: prefs.camId, speakerId: prefs.speakerId });
  }
  function submitKey(e: React.FormEvent) {
    e.preventDefault();
    const raw = keyInput.trim();
    if (!raw) return setKeyError("Paste the invite link or the key you were given.");
    const parsed = parseInvite(raw);
    onKey(parsed?.key ?? raw); // a full link carries #k=...; anything else is treated as a shared passphrase
    setKeyError(null);
  }

  const levelText = !micOn ? "Microphone is off." : preview.micProblem ? "" : preview.heardSound ? "Your microphone is working." : "Say something to test your microphone.";

  return (
    <div className="mx-auto grid w-full max-w-5xl gap-6 px-4 py-6 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] md:py-10">
      <section aria-label="Camera and microphone preview" className="flex flex-col gap-3">
        <div className="tile relative aspect-video overflow-hidden rounded-md border border-border bg-black">
          {camOn && preview.camStream ? <video ref={video} autoPlay playsInline muted className="mirror h-full w-full object-cover" />
            : <div className="grid h-full place-items-center bg-raised">
                <div className="flex flex-col items-center gap-2 text-muted">
                  <span aria-hidden className="grid h-20 w-20 place-items-center rounded-full bg-surface text-3xl font-semibold text-fg">{initials}</span>
                  <span>{camOn ? (preview.camProblem ? "Camera unavailable" : "Starting camera…") : "Camera is off"}</span>
                </div>
              </div>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant={micOn ? "secondary" : "danger-outline"} onClick={() => setMicOn((v) => !v)} aria-label={micOn ? "Mute microphone" : "Unmute microphone"}>
            {micOn ? <Mic size={18} aria-hidden /> : <MicOff size={18} aria-hidden />}{micOn ? "Mute" : "Unmute"}
          </Button>
          <Button variant={camOn ? "secondary" : "danger-outline"} onClick={() => setCamOn((v) => !v)} aria-label={camOn ? "Stop video" : "Start video"}>
            {camOn ? <Camera size={18} aria-hidden /> : <CameraOff size={18} aria-hidden />}{camOn ? "Stop video" : "Start video"}
          </Button>
        </div>
        <div className="flex flex-col gap-1.5">
          <div role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(preview.level * 100)} className="h-2 overflow-hidden rounded-full bg-raised">
            <div className="h-full rounded-full bg-accent transition-[width] duration-100 motion-reduce:transition-none" style={{ width: `${Math.round(preview.level * 100)}%` }} />
          </div>
          <p className="text-sm text-muted" aria-live="polite">{levelText}</p>
        </div>
        {preview.camProblem && camOn && <Problem p={preview.camProblem} onRetry={preview.retry} />}
        {preview.micProblem && micOn && <Problem p={preview.micProblem} onRetry={preview.retry} />}
      </section>

      <section className="flex flex-col gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{info.isHost ? "Start your meeting" : "Ready to join?"}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
            <span className="font-mono text-fg" translate="no">{code}</span>
            {info.isHost && <Badge tone="host">You&apos;re the host</Badge>}
            {info.e2ee && e2eeKey && <Badge><ShieldCheck size={12} aria-hidden className="me-1" />End-to-end encrypted</Badge>}
          </p>
        </div>

        {needsKey ? (
          <form onSubmit={submitKey} className="flex flex-col gap-3 rounded-md border border-border p-4">
            <p className="flex items-start gap-2 text-sm"><Lock size={18} aria-hidden className="mt-0.5 shrink-0" />This meeting is end-to-end encrypted. Open the full invite link, or paste it (or the key you were given) below.</p>
            <Field label="Invite link or key" id="e2ee-key" error={keyError}>
              <Input id="e2ee-key" value={keyInput} onChange={(e) => setKeyInput(e.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} />
            </Field>
            <Button type="submit" variant="primary">Continue</Button>
          </form>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
            <Field label="Your name" id="name" error={nameError} hint="Everyone in the meeting will see this.">
              <Input id="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoComplete="name" required aria-describedby={nameError ? "name-error" : "name-hint"} />
            </Field>
            {info.passwordRequired && (
              <Field label="Meeting password" id="password">
                <Input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" maxLength={128} />
              </Field>
            )}
            <details className="rounded-md border border-border">
              <summary className="min-h-11 cursor-pointer select-none px-3 py-2.5 text-sm font-medium">Devices</summary>
              <div className="flex flex-col gap-3 px-3 pb-3">
                <Field label="Microphone" id="mic">
                  <Select id="mic" value={prefs.micId} onChange={(e) => setPrefs({ micId: e.target.value })}>
                    <option value="">System default</option>{devices.mics.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
                  </Select>
                </Field>
                <Field label="Camera" id="cam">
                  <Select id="cam" value={prefs.camId} onChange={(e) => setPrefs({ camId: e.target.value })}>
                    <option value="">System default</option>{devices.cams.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
                  </Select>
                </Field>
                {sink && (
                  <Field label="Speaker" id="spk">
                    <Select id="spk" value={prefs.speakerId} onChange={(e) => setPrefs({ speakerId: e.target.value })}>
                      <option value="">System default</option>{devices.speakers.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
                    </Select>
                  </Field>
                )}
              </div>
            </details>
            {error && <Alert tone="danger">{error}</Alert>}
            <Button type="submit" variant="primary" disabled={busy} className={cx("min-h-12 text-base")}>
              {busy ? <><Spinner label="Joining" />Joining…</> : info.isHost ? "Start meeting" : "Join meeting"}
            </Button>
            <p className="text-sm text-muted" aria-live="polite">You&apos;ll join with your microphone {micOn ? "on" : "off"} and camera {camOn ? "on" : "off"}. You can change this any time in the meeting.</p>
          </form>
        )}
      </section>
    </div>
  );
}
