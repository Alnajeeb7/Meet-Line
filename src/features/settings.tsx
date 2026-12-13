"use client";
import { useState } from "react";
import { Alert, Button, Card, Field, Select, Switch, buttonClass } from "@/components/ui";
import { usePrefs, type Quality, type Theme } from "@/lib/storage";
import { useClientValue } from "@/lib/use-client-value";
import { useDeviceList, useSinkSupported } from "@/features/prejoin/use-devices";

export function Settings() {
  const [prefs, setPrefs] = usePrefs();
  const devices = useDeviceList();
  const sink = useSinkSupported();
  const [state, setState] = useState<"idle" | "asking" | "ok" | "blocked">("idle");
  // The Android app adds this marker to the user agent. A normal browser never shows the card.
  const inAndroidApp = useClientValue(() => navigator.userAgent.includes("MeetlineAndroid/"), false);

  async function allow() {
    setState("asking");
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true, video: true }).catch(() => navigator.mediaDevices.getUserMedia({ audio: true }));
      s.getTracks().forEach((t) => t.stop()); setState("ok"); devices.refresh();
    } catch { setState("blocked"); }
  }
  const noLabels = devices.mics.every((d) => /^Microphone \d+$/.test(d.label)) && devices.cams.every((d) => /^Camera \d+$/.test(d.label));

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4">
      <h1 className="text-3xl font-semibold tracking-tight">Settings</h1>
      <p className="text-sm text-muted">Saved on this device only. We don&apos;t store these on our servers.</p>

      {inAndroidApp && (
        <Card className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">This app</h2>
          <p className="text-sm text-muted">Connected to <span className="font-mono text-fg" translate="no">{location.host}</span>.</p>
          {/* Intercepted by the app, which then shows its server screen. A browser would just ignore it, which is why it is hidden there. */}
          <a href="meetline-app://change-server" className={buttonClass("secondary", "self-start")}>Change server address</a>
        </Card>
      )}

      <Card className="flex flex-col gap-4">
        <h2 className="text-lg font-semibold">Devices</h2>
        {noLabels && <Button variant="secondary" onClick={() => void allow()} disabled={state === "asking"} className="self-start">Allow camera and microphone</Button>}
        {state === "blocked" && <Alert tone="warn">Your browser blocked access. Use the lock icon in the address bar to allow the camera and microphone. <a className="underline" href="/help#permissions">Step-by-step help</a>.</Alert>}
        <Field label="Microphone" id="s-mic"><Select id="s-mic" value={prefs.micId} onChange={(e) => setPrefs({ micId: e.target.value })}><option value="">System default</option>{devices.mics.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}</Select></Field>
        <Field label="Camera" id="s-cam"><Select id="s-cam" value={prefs.camId} onChange={(e) => setPrefs({ camId: e.target.value })}><option value="">System default</option>{devices.cams.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}</Select></Field>
        {sink ? <Field label="Speaker" id="s-spk"><Select id="s-spk" value={prefs.speakerId} onChange={(e) => setPrefs({ speakerId: e.target.value })}><option value="">System default</option>{devices.speakers.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}</Select></Field>
          : <p className="text-sm text-muted">Your browser can&apos;t choose a speaker. It uses the system default.</p>}
      </Card>

      <Card className="flex flex-col gap-4">
        <h2 className="text-lg font-semibold">Video quality</h2>
        <Field label="Quality limit" id="s-q" hint="Auto adapts to your network, up to 720p on the free plan. Data saver caps video at 360p to use less data.">
          <Select id="s-q" value={prefs.quality} onChange={(e) => setPrefs({ quality: e.target.value as Quality })}><option value="auto">Auto (up to 720p)</option><option value="360">Data saver (360p)</option></Select>
        </Field>
      </Card>

      <Card className="flex flex-col gap-4">
        <h2 className="text-lg font-semibold">Appearance</h2>
        <Field label="Theme" id="s-theme"><Select id="s-theme" value={prefs.theme} onChange={(e) => setPrefs({ theme: e.target.value as Theme })}><option value="system">Match my device</option><option value="dark">Dark</option><option value="light">Light</option></Select></Field>
      </Card>

      <Card className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">Hosting</h2>
        <Switch checked={prefs.defaultWaitingRoom} onChange={(v) => setPrefs({ defaultWaitingRoom: v })} label="Waiting room for new meetings" description="You can still change it during a meeting." />
      </Card>
    </div>
  );
}
