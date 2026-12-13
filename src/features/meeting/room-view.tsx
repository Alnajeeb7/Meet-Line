"use client";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import {
  Camera as CamIcon, CameraOff, Clock, Ellipsis, Lock, LockOpen, Maximize, MessageSquare, Mic, MicOff, Minimize,
  MonitorUp, PhoneOff, PictureInPicture2, Settings, ShieldCheck, Signal, TriangleAlert, Users, Volume2, DoorClosed, DoorOpen,
} from "lucide-react";
import { Alert, Badge, Button, Field, Select, cx } from "@/components/ui";
import { ConfirmDialog, CopyButton, Dialog, MenuButton, useToast } from "@/components/client";
import { ApiError, api, type Admitted, type ModAction, type Roster } from "@/lib/api";
import { invitePath, keyStore } from "@/lib/invite";
import { usePrefs } from "@/lib/storage";
import { WARN_BEFORE_LIMIT_MS } from "@/server/entitlements";
import { useDeviceList, useSinkSupported } from "@/features/prejoin/use-devices";
import type { RtcSession, SessionSnapshot } from "@/features/rtc/types";
import { LEVEL_TEXT, buildReport, formatDuration, gridCols, gridColsPhone, pickVisible } from "./layout";
import { ChatPanel, PeoplePanel } from "./panels";
import { Tile } from "./tiles";

function useMediaQuery(q: string) {
  return useSyncExternalStore((cb) => { const m = matchMedia(q); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); }, () => matchMedia(q).matches, () => false);
}

function Ctl({ icon, label, text, onClick, danger, badge, active, disabled, expanded, controls }: {
  icon: React.ReactNode; label: string; text: string; onClick?: () => void; danger?: boolean; badge?: number; active?: boolean; disabled?: boolean; expanded?: boolean; controls?: string;
}) {
  return (
    <button type="button" aria-label={label} onClick={onClick} disabled={disabled} aria-expanded={expanded} aria-controls={controls}
      className={cx("relative flex min-h-12 min-w-12 flex-col items-center justify-center gap-0.5 rounded-md px-1.5 py-1 text-xs font-medium transition-colors duration-[160ms] disabled:opacity-50 sm:min-w-14 sm:px-2",
        danger ? "border border-danger text-danger hover:bg-raised" : active ? "bg-accent text-on-accent" : "text-fg hover:bg-raised")}>
      <span aria-hidden className="relative">{icon}{!!badge && badge > 0 && <span className="absolute -end-2 -top-2 grid min-h-4 min-w-4 place-items-center rounded-full bg-accent px-1 text-[10px] leading-4 text-on-accent">{badge}</span>}</span>
      <span>{text}</span>
    </button>
  );
}

export function RoomView({ code, session, snap, admitted, e2eeKey }: { code: string; session: RtcSession; snap: SessionSnapshot; admitted: Admitted; e2eeKey: string | null }) {
  const toast = useToast();
  const [, setPrefs] = usePrefs();
  const phone = useMediaQuery("(max-width: 639px)");
  const sink = useSinkSupported();
  const devices = useDeviceList();
  const [panel, setPanel] = useState<null | "chat" | "people">(null);
  const [rosterRaw, setRoster] = useState<Roster | null>(null);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<{ id: string; name: string } | null>(null);
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [chatSeen, setChatSeen] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);

  const local = snap.local;

  const role = local?.role ?? admitted.role;
  const isMod = role !== "guest";
  const roster = isMod ? rosterRaw : null; // a demoted or non-moderator never sees stale waiting-room data
  const hostPower = role === "host" || (role === "cohost" && !!roster && !roster.meeting.hostPresent);
  const micOn = !!local?.micOn, camOn = !!local?.cameraOn, sharing = !!local?.screenOn;
  const endsAt = new Date(roster?.meeting.endsAt ?? admitted.endsAt).getTime();
  const msLeft = endsAt - now;

  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, []);
  useEffect(() => { const f = () => setFullscreen(!!document.fullscreenElement); document.addEventListener("fullscreenchange", f); return () => document.removeEventListener("fullscreenchange", f); }, []);

  // ---- moderators poll the roster: the waiting room lives on the server, not in the media room
  const loadRoster = useCallback(async () => {
    try { setRoster(await api.roster(code)); } catch { /* the media connection reports an ended meeting; a failed poll just retries */ }
  }, [code]);
  useEffect(() => {
    if (!isMod) return;
    let off = false;
    const tick = () => api.roster(code).then((r) => { if (!off) setRoster(r); }, () => undefined); // a failed poll just tries again
    void tick();
    const id = setInterval(tick, 3000);
    return () => { off = true; clearInterval(id); };
  }, [isMod, code]);

  const seenWaiting = useRef(new Set<string>());
  useEffect(() => {
    for (const w of roster?.participants ?? []) {
      if (w.state === "waiting" && !seenWaiting.current.has(w.id)) { seenWaiting.current.add(w.id); toast(`${w.displayName} is waiting to join`); }
    }
  }, [roster, toast]);

  const lastEvent = useRef(0);
  useEffect(() => {
    for (const e of snap.events) {
      if (e.id <= lastEvent.current) continue;
      lastEvent.current = e.id;
      if (e.kind === "joined" && Date.now() - (snap.connectedAt ?? 0) < 2500) continue; // people already here when you arrive
      toast(e.text);
    }
  }, [snap.events, snap.connectedAt, toast]);

  // ---- tiles: cap what is rendered, and unsubscribe from the rest
  const remote = snap.participants;
  const cap = phone ? 4 : 16;
  const shown = useMemo(() => pickVisible(remote, cap - 1), [remote, cap]);
  const shownKey = shown.map((p) => p.identity).join(",");
  useEffect(() => { session.setVisible(new Set(shownKey ? shownKey.split(",") : [])); }, [session, shownKey]);
  const hidden = remote.length - shown.length;
  const sharer = remote.find((p) => p.screenOn && p.tracks.some((t) => t.source === "screen"));
  const tiles = [...shown, ...(local ? [local] : [])];

  // ---- actions
  const act = useCallback(async (id: string, action: ModAction, ok?: string) => {
    try { await api.moderate(code, id, action); if (ok) toast(ok); void loadRoster(); }
    catch (e) { toast((e as ApiError).message, "danger"); }
  }, [code, loadRoster, toast]);
  const toggleLock = async () => {
    try { await api.update(code, { locked: !roster?.meeting.locked }); void loadRoster(); toast(roster?.meeting.locked ? "Meeting unlocked" : "Meeting locked: no one new can join"); }
    catch (e) { toast((e as ApiError).message, "danger"); }
  };
  const toggleWaitingRoom = async () => {
    try { await api.update(code, { waitingRoom: !roster?.meeting.waitingRoom }); void loadRoster(); toast(roster?.meeting.waitingRoom ? "Waiting room off" : "Waiting room on"); }
    catch (e) { toast((e as ApiError).message, "danger"); }
  };
  const endForAll = async () => {
    setBusy(true);
    try { await api.end(code); } catch (e) { toast((e as ApiError).message, "danger"); setBusy(false); setConfirmEnd(false); }
  };
  const inviteLink = () => location.origin + invitePath(code, admitted.e2ee ? (e2eeKey ?? keyStore.get(code) ?? undefined) : undefined);
  const showPanel = (next: null | "chat" | "people") => { if (panel === "chat" || next === "chat") setChatSeen(snap.chat.length); setPanel(next); };
  const togglePanel = (p: "chat" | "people") => showPanel(panel === p ? null : p);
  const unread = panel === "chat" ? 0 : Math.max(0, snap.chat.filter((m) => !m.mine).length - snap.chat.slice(0, chatSeen).filter((m) => !m.mine).length);

  const pipSupported = typeof document !== "undefined" && document.pictureInPictureEnabled;
  const popOut = async () => {
    const el = document.querySelector<HTMLVideoElement>('[data-remote-video="true"] video');
    if (!el) { toast("There's no one else's video to pop out yet."); return; }
    try { await el.requestPictureInPicture(); } catch { toast("Picture-in-picture isn't available for this video.", "danger"); }
  };
  const toggleFullscreen = async () => { try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); } catch { /* not allowed here */ } };

  // keyboard: M toggles the microphone, V the camera. Ignored while typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.ctrlKey || e.metaKey || e.altKey || t?.closest("input, textarea, select, [contenteditable=true], dialog")) return;
      if (e.key === "m") void session.setMic(!micOn); else if (e.key === "v") void session.setCamera(!camOn);
    };
    window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey);
  }, [session, micOn, camOn]);

  const q = snap.quality;
  const problemKey = snap.deviceProblem ? `${snap.deviceProblem.kind}:${snap.deviceProblem.reason}` : null;
  const colsDesktop = gridCols(tiles.length), colsPhone = gridColsPhone(tiles.length);
  const canShare = typeof navigator !== "undefined" && !!navigator.mediaDevices?.getDisplayMedia && !phone;

  return (
    <div className="flex h-dvh flex-col bg-bg" data-testid="room" data-phase={snap.phase}>
      {/* ---------------------------------------------------------------- top bar */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 px-3">
        <div className="flex min-w-0 items-center gap-2">
          <CopyButton variant="ghost" text={inviteLink()} label={code} className="px-2 font-mono [&_svg]:order-first" />
          {roster?.meeting.locked && <Badge><Lock size={12} aria-hidden className="me-1" />Locked</Badge>}
          {snap.e2ee === "on" && <Badge><ShieldCheck size={12} aria-hidden className="me-1" />End-to-end encrypted</Badge>}
        </div>
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => setDetailsOpen(true)} aria-label={`Connection: ${LEVEL_TEXT[q.level]}. Show details`}
            className="inline-flex min-h-11 items-center gap-2 rounded-md px-2 text-sm hover:bg-raised">
            <Signal size={16} aria-hidden className={q.level === "poor" ? "text-danger" : ""} />
            <span>{LEVEL_TEXT[q.level]}</span>
          </button>
          <span className="inline-flex min-h-11 items-center gap-1.5 px-2 text-sm tabular-nums text-muted" aria-label="Time in meeting"><Clock size={14} aria-hidden />{formatDuration(now - (snap.connectedAt ?? now))}</span>
        </div>
      </header>

      {/* ---------------------------------------------------------------- body */}
      <div className="flex min-h-0 flex-1 gap-3 px-3 pb-3">
        <div className="flex min-w-0 flex-1 flex-col gap-3" data-testid="tiles">
          {snap.phase === "reconnecting" && <Alert tone="warn" className="flex items-center gap-2" ><TriangleAlert size={16} aria-hidden />Reconnecting… Audio and video resume when you&apos;re back online.</Alert>}
          {snap.audioBlocked && <Alert tone="warn" className="flex flex-wrap items-center justify-between gap-2"><span className="flex items-center gap-2"><Volume2 size={16} aria-hidden />Your browser is blocking sound.</span><Button variant="primary" onClick={() => void session.startAudio()}>Turn on sound</Button></Alert>}
          {snap.deviceProblem && problemKey !== dismissed && <Alert tone="warn" className="flex flex-wrap items-center justify-between gap-2"><span>{snap.deviceProblem.message}</span><Button variant="secondary" onClick={() => setDismissed(problemKey)}>Dismiss</Button></Alert>}
          {msLeft <= WARN_BEFORE_LIMIT_MS && (
            <Alert tone={msLeft <= 60_000 ? "danger" : "warn"} className="flex items-center gap-2">
              <Clock size={16} aria-hidden />{msLeft > 0 ? `This meeting ends in ${formatDuration(msLeft)} because of the free plan's time limit.` : "The time limit has been reached. The meeting is ending."}
            </Alert>
          )}
          {sharing && <Alert tone="info" className="flex flex-wrap items-center justify-between gap-2"><span className="flex items-center gap-2"><MonitorUp size={16} aria-hidden />You&apos;re sharing your screen.</span><Button variant="secondary" onClick={() => void session.setScreenShare(false)}>Stop sharing</Button></Alert>}

          {sharer ? (
            <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">
              <Tile p={sharer} source="screen" className="min-h-0 flex-1 lg:h-full" />
              <div className="flex shrink-0 gap-3 overflow-x-auto lg:w-56 lg:flex-col lg:overflow-y-auto lg:overflow-x-hidden">
                {tiles.map((p) => <Tile key={p.identity} p={p} className="aspect-video w-44 shrink-0 lg:w-full" />)}
              </div>
            </div>
          ) : (
            <div className="relative min-h-0 flex-1">
              <div className="grid h-full auto-rows-fr gap-3 [grid-template-columns:repeat(var(--cm),minmax(0,1fr))] sm:[grid-template-columns:repeat(var(--c),minmax(0,1fr))]"
                style={{ "--c": colsDesktop, "--cm": colsPhone } as React.CSSProperties}>
                {tiles.map((p) => <Tile key={p.identity} p={p} />)}
              </div>
              {remote.length === 0 && (
                <div className="pointer-events-none absolute inset-x-0 top-3 flex justify-center px-3">
                  <div className="pointer-events-auto rounded-md border border-border bg-surface px-4 py-3 text-center text-sm">
                    <p className="font-medium">You&apos;re the only one here</p>
                    <p className="mb-2 text-muted">Share the invite link so others can join.</p>
                    <CopyButton variant="primary" text={inviteLink()} label="Copy invite link" />
                  </div>
                </div>
              )}
            </div>
          )}
          {hidden > 0 && <p className="text-center text-sm text-muted" role="status">+{hidden} more {hidden === 1 ? "person" : "people"} in the meeting (video paused to save bandwidth). Speakers appear automatically.</p>}
        </div>

        {panel === "people" && (
          <PeoplePanel everyone={tiles.filter(Boolean).sort((a, b) => Number(b.isLocal) - Number(a.isLocal))} roster={roster} isMod={isMod} hostPower={hostPower}
            onAdmit={(id, n) => void act(id, "admit", `${n} admitted`)} onDeny={(id) => void act(id, "deny")}
            onMute={(id, n) => void act(id, "mute", `Muted ${n}`)} onPromote={(id, n) => void act(id, "promote", `${n} is now a co-host`)}
            onRemove={(id, n) => setConfirmRemove({ id, name: n })} onClose={() => showPanel(null)} />
        )}
        {panel === "chat" && <ChatPanel messages={snap.chat} onSend={(t) => session.sendChat(t)} onClose={() => showPanel(null)} />}
      </div>

      {/* ---------------------------------------------------------------- control bar */}
      <div className="safe-bottom flex shrink-0 justify-center px-3 pt-1">
        <nav aria-label="Meeting controls" className="glass flex max-w-full flex-wrap items-center justify-center gap-0.5 rounded-md p-1 sm:gap-1 sm:p-1.5">
          <Ctl icon={micOn ? <Mic size={22} /> : <MicOff size={22} />} label={micOn ? "Mute microphone" : "Unmute microphone"} text={micOn ? "Mute" : "Unmute"} onClick={() => void session.setMic(!micOn)} />
          <Ctl icon={camOn ? <CamIcon size={22} /> : <CameraOff size={22} />} label={camOn ? "Stop video" : "Start video"} text={camOn ? "Stop video" : "Start video"} onClick={() => void session.setCamera(!camOn)} />
          {canShare && <Ctl icon={<MonitorUp size={22} />} label={sharing ? "Stop sharing" : "Share screen"} text={sharing ? "Stop share" : "Share"} active={sharing} onClick={() => void session.setScreenShare(!sharing)} />}
          <Ctl icon={<MessageSquare size={22} />} label="Chat" text="Chat" badge={unread} active={panel === "chat"} expanded={panel === "chat"} controls="panel-chat" onClick={() => togglePanel("chat")} />
          <Ctl icon={<Users size={22} />} label="People" text="People" badge={isMod ? (roster?.participants.filter((x) => x.state === "waiting").length ?? 0) : 0} active={panel === "people"} expanded={panel === "people"} controls="panel-people" onClick={() => togglePanel("people")} />
          <MenuButton up align="end"
            trigger={(t) => <button type="button" {...t} aria-label="More options" className="flex min-h-12 min-w-12 flex-col items-center justify-center gap-0.5 rounded-md px-1.5 py-1 text-xs font-medium hover:bg-raised sm:min-w-14 sm:px-2"><Ellipsis size={22} aria-hidden /><span>More</span></button>}
            items={[
              { label: "Device settings", icon: <Settings size={16} aria-hidden />, onSelect: () => setDevicesOpen(true) },
              { label: fullscreen ? "Exit full screen" : "Full screen", icon: fullscreen ? <Minimize size={16} aria-hidden /> : <Maximize size={16} aria-hidden />, onSelect: () => void toggleFullscreen(), hidden: typeof document !== "undefined" && !document.fullscreenEnabled },
              { label: "Picture in picture", icon: <PictureInPicture2 size={16} aria-hidden />, onSelect: () => void popOut(), hidden: !pipSupported },
              { label: roster?.meeting.locked ? "Unlock meeting" : "Lock meeting", icon: roster?.meeting.locked ? <LockOpen size={16} aria-hidden /> : <Lock size={16} aria-hidden />, onSelect: () => void toggleLock(), hidden: !hostPower },
              { label: roster?.meeting.waitingRoom ? "Turn waiting room off" : "Turn waiting room on", icon: roster?.meeting.waitingRoom ? <DoorOpen size={16} aria-hidden /> : <DoorClosed size={16} aria-hidden />, onSelect: () => void toggleWaitingRoom(), hidden: !hostPower },
              { label: "End meeting for everyone", icon: <PhoneOff size={16} aria-hidden />, danger: true, onSelect: () => setConfirmEnd(true), hidden: !hostPower },
            ]} />
          <Ctl icon={<PhoneOff size={22} />} label="Leave meeting" text="Leave" danger onClick={() => void session.leave()} />
        </nav>
      </div>

      {/* ---------------------------------------------------------------- dialogs */}
      <ConfirmDialog open={confirmEnd} danger busy={busy} title="End the meeting for everyone?" confirmLabel="End for everyone" onCancel={() => setConfirmEnd(false)} onConfirm={() => void endForAll()}
        body={<>Everyone will be disconnected and the link will stop working. This can&apos;t be undone. To leave but keep the meeting open for others, choose <strong>Leave</strong> instead.</>} />
      <ConfirmDialog open={!!confirmRemove} danger title={`Remove ${confirmRemove?.name ?? ""}?`} confirmLabel="Remove" onCancel={() => setConfirmRemove(null)}
        onConfirm={() => { if (confirmRemove) void act(confirmRemove.id, "remove", `Removed ${confirmRemove.name}`); setConfirmRemove(null); }}
        body="They will be disconnected and won't be able to rejoin with this link unless you start a new meeting." />

      <Dialog open={devicesOpen} onClose={() => setDevicesOpen(false)} title="Device settings">
        <div className="flex flex-col gap-3">
          <Field label="Microphone" id="d-mic"><Select id="d-mic" value={snap.activeDevices.audioinput} onChange={(e) => { void session.switchDevice("audioinput", e.target.value); setPrefs({ micId: e.target.value }); }}>
            {devices.mics.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}</Select></Field>
          <Field label="Camera" id="d-cam"><Select id="d-cam" value={snap.activeDevices.videoinput} onChange={(e) => { void session.switchDevice("videoinput", e.target.value); setPrefs({ camId: e.target.value }); }}>
            {devices.cams.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}</Select></Field>
          {sink ? (
            <Field label="Speaker" id="d-spk"><Select id="d-spk" value={snap.activeDevices.audiooutput} onChange={(e) => { void session.switchDevice("audiooutput", e.target.value); setPrefs({ speakerId: e.target.value }); }}>
              {devices.speakers.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}</Select></Field>
          ) : <p className="text-sm text-muted">Your browser plays sound through the system default speaker. Change it in your device&apos;s sound settings.</p>}
        </div>
      </Dialog>

      <Dialog open={detailsOpen} onClose={() => setDetailsOpen(false)} title="Connection details">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          {([["Quality", LEVEL_TEXT[q.level]], ["Round-trip time", q.rttMs === null ? "n/a" : `${q.rttMs} ms`], ["Packet loss", q.lossPct === null ? "n/a" : `${q.lossPct}%`],
            ["Jitter", q.jitterMs === null ? "n/a" : `${q.jitterMs} ms`], ["Receiving", q.kbps === null ? "n/a" : `${q.kbps} kbps`],
            ["Path", q.candidate === "relay" ? "Relayed (TURN)" : q.candidate === "unknown" ? "Unknown" : `Direct (${q.candidate})`], ["Incoming video", q.resolution ?? "n/a"]] as const)
            .map(([k, v]) => <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd>{v}</dd></div>)}
        </dl>
        {q.limitation && <Alert tone="warn">Your video quality was reduced because {q.limitation === "cpu" ? "your computer is under heavy load" : "your network is slow"}.</Alert>}
        <div className="flex flex-wrap gap-2">
          <CopyButton text={buildReport(q, { e2ee: snap.e2ee, userAgent: navigator.userAgent, now: new Date(), phase: snap.phase })} label="Copy report" />
          <Link href="/help#diagnostics" target="_blank" className="inline-flex min-h-11 items-center rounded-md px-4 text-sm underline">Run full diagnostics</Link>
        </div>
        <p className="text-sm text-muted">The report has no IP addresses, names or meeting codes.</p>
      </Dialog>
    </div>
  );
}
