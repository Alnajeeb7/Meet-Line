"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { Alert, Button, ButtonLink, Card, Spinner } from "@/components/ui";
import { ToastProvider } from "@/components/client";
import { ApiError, api, type Admitted, type JoinResponse, type Lookup } from "@/lib/api";
import { keyForCode, keyStore } from "@/lib/invite";
import { usePrefs } from "@/lib/storage";
import { Prejoin, type JoinChoice } from "@/features/prejoin/prejoin";
import { E2eeUnsupportedError, createSession } from "@/features/rtc/session";
import { useSessionSnapshot } from "@/features/rtc/use-session";
import { useTelemetry } from "@/features/rtc/telemetry";
import type { RtcSession } from "@/features/rtc/types";
import { RoomView } from "./room-view";

type Stage =
  | { name: "loading" } | { name: "notfound" } | { name: "blocked" }
  | { name: "prejoin" } | { name: "requesting" } | { name: "waiting" } | { name: "connecting" }
  | { name: "live" } | { name: "failed"; message: string; retry: boolean } | { name: "error"; message: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const TRANSIENT = new Set(["network", "unavailable", "rate_limited", "internal"]);

const Center = ({ children }: { children: React.ReactNode }) => <div className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-4 py-10">{children}</div>;

export function MeetingClient({ code }: { code: string }) {
  const router = useRouter();
  const [prefs] = usePrefs();
  const prefsRef = useRef(prefs); prefsRef.current = prefs;
  const telemetry = useTelemetry();
  const [stage, setStage] = useState<Stage>({ name: "loading" });
  const [info, setInfo] = useState<Lookup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [e2eeKey, setE2eeKey] = useState<string | null>(null);
  const [session, setSession] = useState<RtcSession | null>(null);
  const [admitted, setAdmitted] = useState<Admitted | null>(null);
  const run = useRef(0); // bumping this cancels any join loop that is still sleeping or polling
  const sessionRef = useRef<RtcSession | null>(null);
  const choice = useRef<JoinChoice | null>(null);
  const startedAt = useRef(0);
  const reportedJoin = useRef(false);
  const snap = useSessionSnapshot(session);

  useEffect(() => {
    let off = false;
    api.lookup(code)
      .then((i) => { if (off) return; setInfo(i); setE2eeKey(keyForCode(code)); setStage({ name: "prejoin" }); })
      .catch((e: ApiError) => { if (!off) setStage(e.code === "not_found" ? { name: "notfound" } : { name: "error", message: e.message }); });
    return () => { off = true; };
  }, [code]);

  useEffect(() => () => { run.current++; void sessionRef.current?.leave(); }, []);

  const onJoinError = useCallback((e: ApiError) => {
    switch (e.code) {
      case "bad_password": setError("That password isn't right."); break;
      case "meeting_full": setError("This meeting is full right now."); break;
      case "rate_limited": setError("Too many attempts. Wait a minute, then try again."); break;
      case "forbidden": setStage({ name: "blocked" }); return;
      case "not_found": setStage({ name: "notfound" }); return;
      default: setError(e.message);
    }
    setStage({ name: "prejoin" });
  }, []);

  const connect = useCallback(async (res: Admitted, c: JoinChoice, my: number) => {
    setStage({ name: "connecting" }); setAdmitted(res);
    const key = res.e2ee ? (e2eeKey ?? keyForCode(code)) : null;
    if (res.e2ee && !key) { setStage({ name: "failed", message: "This meeting is encrypted and needs its key. Open the full invite link.", retry: false }); return; }
    const maxVideoHeight = Math.min(res.limits.maxVideoHeight, prefsRef.current.quality === "360" ? 360 : 720) as 360 | 720;
    let s: RtcSession;
    try {
      s = createSession({ e2eeKey: key, maxVideoHeight, forceRelay: new URLSearchParams(location.search).get("relay") === "1", micId: c.micId, camId: c.camId, speakerId: c.speakerId, telemetry });
    } catch (e) {
      telemetry({ type: "failure", reason: "e2ee_unsupported" });
      setStage({ name: "failed", message: e instanceof E2eeUnsupportedError ? e.message : "Couldn't start the call in this browser.", retry: false });
      return;
    }
    sessionRef.current = s; setSession(s); reportedJoin.current = false;
    try {
      await s.connect(res.serverUrl, res.token, { mic: c.mic, camera: c.camera });
      if (my !== run.current) { await s.leave(); return; }
      setStage({ name: "live" });
    } catch {
      if (my === run.current) setStage({ name: "failed", message: "We couldn't connect to the meeting. Your network may be blocking calls. Check the connection, then try again.", retry: true });
    }
  }, [code, e2eeKey, telemetry]);

  const startJoin = useCallback(async (c: JoinChoice) => {
    choice.current = c; setError(null); setStage({ name: "requesting" }); startedAt.current = Date.now();
    const my = ++run.current;
    let waited = false;
    for (;;) {
      let res: JoinResponse;
      try { res = await api.join(code, { displayName: c.name, password: c.password || undefined }); }
      catch (e) {
        if (my !== run.current) return;
        const err = e as ApiError;
        if (waited && TRANSIENT.has(err.code)) { await sleep(5000); if (my !== run.current) return; continue; } // a blip must not drop someone from the queue
        return onJoinError(err);
      }
      if (my !== run.current) return;
      if (res.status === "admitted") return connect(res, c, my);
      waited = true; setStage({ name: "waiting" });
      await sleep(2500 + Math.random() * 1500);
      if (my !== run.current) return;
    }
  }, [code, connect, onJoinError]);

  // Where a session ends decides where the person goes next.
  useEffect(() => {
    if (snap.phase !== "ended" || !snap.endReason || snap.endReason === "connection_failed") return;
    router.replace(`/ended?reason=${snap.endReason}&code=${code}`);
  }, [snap.phase, snap.endReason, router, code]);
  // Losing the connection mid-call is derived from the session, not copied into state.
  const lost = stage.name === "live" && snap.phase === "ended" && snap.endReason === "connection_failed";
  const view: Stage = lost ? { name: "failed", message: "You lost the connection to the meeting.", retry: true } : stage;

  useEffect(() => {
    if (snap.firstRemoteAudioAt && !reportedJoin.current && startedAt.current) {
      reportedJoin.current = true;
      telemetry({ type: "join", ms: snap.firstRemoteAudioAt - startedAt.current });
    }
  }, [snap.firstRemoteAudioAt, telemetry]);

  const retry = useCallback(async () => {
    await sessionRef.current?.leave().catch(() => undefined);
    sessionRef.current = null; setSession(null);
    if (choice.current) void startJoin(choice.current); else setStage({ name: "prejoin" });
  }, [startJoin]);

  const home = <div className="flex flex-wrap gap-2"><ButtonLink href="/" variant="secondary">Home</ButtonLink><ButtonLink href="/new" variant="primary">New meeting</ButtonLink></div>;

  switch (view.name) {
    case "loading": return <Center><div className="flex items-center gap-3 text-muted"><Spinner label="Loading meeting" />Loading…</div></Center>;
    case "notfound": return <Center><Card className="flex flex-col gap-3"><h1 className="text-xl font-semibold">Meeting not found</h1><p className="text-muted">This meeting doesn&apos;t exist, has ended, or the link is incomplete. Check the code and try again.</p>{home}</Card></Center>;
    case "blocked": return <Center><Card className="flex flex-col gap-3"><h1 className="flex items-center gap-2 text-xl font-semibold"><ShieldAlert aria-hidden size={22} />You can&apos;t join this meeting</h1><p className="text-muted">The host may have locked the meeting, or didn&apos;t let you in. Ask them to send you a new invite.</p>{home}</Card></Center>;
    case "error": return <Center><Alert tone="danger">{view.message}</Alert><Button variant="primary" onClick={() => location.reload()}>Try again</Button></Center>;
    case "waiting": return (
      <Center><Card className="flex flex-col items-center gap-4 text-center">
        <Spinner label="Waiting" /><h1 className="text-xl font-semibold">Waiting for the host to let you in</h1>
        <p className="text-muted" role="status">You&apos;ll join automatically as soon as you&apos;re admitted. Keep this tab open.</p>
        <Button variant="secondary" onClick={() => { run.current++; setStage({ name: "prejoin" }); }}>Cancel</Button>
      </Card></Center>
    );
    case "connecting": return <Center><div className="flex items-center gap-3"><Spinner label="Connecting" /><span>Connecting to the meeting…</span></div></Center>;
    case "failed": return (
      <Center><Card className="flex flex-col gap-3"><h1 className="text-xl font-semibold">Couldn&apos;t stay connected</h1><p className="text-muted">{view.message}</p>
        <div className="flex flex-wrap gap-2">{view.retry && <Button variant="primary" onClick={() => void retry()}>Try again</Button>}<ButtonLink href="/help#diagnostics" variant="secondary">Run diagnostics</ButtonLink><ButtonLink href="/" variant="ghost">Home</ButtonLink></div>
      </Card></Center>
    );
    case "live": return admitted && session ? (
      <ToastProvider><RoomView code={code} session={session} snap={snap} admitted={admitted} e2eeKey={e2eeKey} /></ToastProvider>
    ) : null;
    default: return info ? (
      <Prejoin code={code} info={info} error={error} busy={view.name === "requesting"} e2eeKey={info.e2ee ? e2eeKey : null}
        onKey={(k) => { keyStore.set(code, k); setE2eeKey(k); }} onJoin={(c) => void startJoin(c)} />
    ) : null;
  }
}
