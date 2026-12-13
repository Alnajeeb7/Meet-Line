"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Lock, Share2 } from "lucide-react";
import { Alert, Badge, Button, Card, Field, Input, Spinner, Switch, cx } from "@/components/ui";
import { CopyButton } from "@/components/client";
import { ApiError, api, type Created } from "@/lib/api";
import { e2eeLikelySupported } from "@/lib/e2ee-support";
import { invitePath, inviteUrl, keyStore, newE2eeKey } from "@/lib/invite";
import { usePrefs } from "@/lib/storage";
import { useClientValue } from "@/lib/use-client-value";

export function CreateMeeting() {
  const router = useRouter();
  const [prefs, setPrefs] = usePrefs();
  const [mode, setMode] = useState<"group" | "one_to_one">("group");
  const [password, setPassword] = useState("");
  const [waitingChoice, setWaitingRoom] = useState<boolean | null>(null); // null = "use the saved default"
  const waitingRoom = waitingChoice ?? prefs.defaultWaitingRoom;
  const [e2ee, setE2ee] = useState(false);
  const [nameDraft, setName] = useState<string | null>(null);
  const name = nameDraft ?? prefs.name;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pwError, setPwError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ meeting: Created; key?: string } | null>(null);
  const e2eeOk = useClientValue(e2eeLikelySupported, true);
  const canShare = useClientValue(() => typeof navigator.share === "function", false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (password && password.length < 4) { setPwError("Use at least 4 characters, or leave it empty."); return; }
    setPwError(null); setError(null); setBusy(true);
    try {
      const key = e2ee ? newE2eeKey() : undefined; // generated here: the server never sees it
      const meeting = await api.create({ mode, password: password || undefined, waitingRoom, e2ee });
      if (key) keyStore.set(meeting.code, key);
      if (name.trim()) setPrefs({ name: name.trim() });
      setCreated({ meeting, key });
    } catch (err) { setError((err as ApiError).message); }
    finally { setBusy(false); }
  }

  if (created) {
    const { meeting, key } = created;
    const link = inviteUrl(location.origin, meeting.code, key);
    return (
      <div className="mx-auto flex max-w-xl flex-col gap-4">
        <h1 className="text-3xl font-semibold tracking-tight">Your meeting is ready</h1>
        <Card className="flex flex-col gap-4">
          <div>
            <p className="text-sm text-muted">Meeting code</p>
            <p className="font-mono text-3xl font-semibold tracking-wide" translate="no" data-testid="meeting-code">{meeting.code}</p>
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="link" className="text-sm font-medium">Invite link</label>
            <Input id="link" readOnly value={link} onFocus={(e) => e.currentTarget.select()} className="font-mono text-sm" />
            <div className="flex flex-wrap gap-2">
              <CopyButton text={link} label="Copy invite link" variant="primary" />
              {canShare && <Button variant="secondary" onClick={() => void navigator.share({ title: "Join my meeting", url: link }).catch(() => undefined)}><Share2 size={18} aria-hidden />Share</Button>}
            </div>
          </div>
          <div className="flex flex-wrap gap-2 text-sm">
            <Badge>{meeting.limits.maxParticipants === 2 ? "One-to-one" : `Up to ${meeting.limits.maxParticipants} people`}</Badge>
            <Badge>{meeting.limits.maxMinutes >= 1440 ? "Up to 24 hours" : `${meeting.limits.maxMinutes} minutes`}</Badge>
            <Badge>{waitingRoom ? "Waiting room on" : "Waiting room off"}</Badge>
            {password && <Badge>Password set</Badge>}
            {key && <Badge><Lock size={12} aria-hidden className="me-1" />End-to-end encrypted</Badge>}
          </div>
          {key && <Alert tone="warn">The encryption key is part of this link, after the <code>#</code>. Anyone who has the whole link can join and decrypt, so send it only to people you trust. A code on its own won&apos;t work for this meeting.</Alert>}
          {password && <p className="text-sm text-muted">Share the password separately from the link.</p>}
          <p className="text-sm text-muted">The time limit starts when the first person joins. You&apos;re the host on this device: if you clear your browser data you will lose host control.</p>
          <Button variant="primary" className="min-h-12 text-base" onClick={() => router.push(invitePath(meeting.code, key))}>Start meeting</Button>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4">
      <h1 className="text-3xl font-semibold tracking-tight">New meeting</h1>
      <form onSubmit={submit} noValidate>
        <Card className="flex flex-col gap-5">
          <Field label="Your name (optional)" id="host-name" hint="Shown to others. You can also set it before you join.">
            <Input id="host-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoComplete="name" />
          </Field>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">Meeting type</legend>
            {([["group", "Group", "Up to 8 people for 60 minutes"], ["one_to_one", "One-to-one", "Two people, up to 24 hours"]] as const).map(([v, t, d]) => (
              <label key={v} className={cx("flex min-h-11 cursor-pointer items-start gap-3 rounded-md border p-3", mode === v ? "border-accent" : "border-border")}>
                <input type="radio" name="mode" value={v} checked={mode === v} onChange={() => setMode(v)} className="mt-1 h-4 w-4 accent-[var(--accent)]" />
                <span><span className="block font-medium">{t}</span><span className="text-sm text-muted">{d}</span></span>
              </label>
            ))}
          </fieldset>

          <Switch checked={waitingRoom} onChange={(v) => { setWaitingRoom(v); setPrefs({ defaultWaitingRoom: v }); }} label="Waiting room" description="You approve each person before they join." />
          <Field label="Password (optional)" id="pw" error={pwError} hint="People need it in addition to the link.">
            <Input id="pw" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" maxLength={128} />
          </Field>
          <Switch checked={e2ee} onChange={setE2ee} disabled={!e2eeOk} label="End-to-end encryption"
            description={e2eeOk ? "Audio, video and chat are encrypted with a key that never reaches our servers. Everyone joins with the full link." : "This browser doesn't support end-to-end encryption."} />

          {error && <Alert tone="danger">{error}</Alert>}
          <Button type="submit" variant="primary" disabled={busy} className="min-h-12 text-base">{busy ? <><Spinner label="Creating" />Creating…</> : "Create meeting"}</Button>
        </Card>
      </form>
    </div>
  );
}
