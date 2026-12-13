"use client";
import { useState } from "react";
import { CircleAlert, CircleCheck, CircleX, Info, Loader } from "lucide-react";
import { Button } from "@/components/ui";
import { CopyButton } from "@/components/client";
import { api } from "@/lib/api";
import { e2eeLikelySupported } from "@/lib/e2ee-support";
import { describeMediaError } from "@/features/prejoin/use-devices";

type Status = "idle" | "running" | "pass" | "warn" | "fail" | "info";
interface Row { id: string; label: string; status: Status; detail: string }

const INITIAL: Row[] = [
  ["support", "Browser support"], ["camera", "Camera"], ["mic", "Microphone"], ["api", "Meetline service"],
  ["signal", "Media server (HTTPS)"], ["udp", "Direct connection (UDP via STUN)"], ["relay", "Relay (TURN)"],
].map(([id, label]) => ({ id: id!, label: label!, status: "idle" as Status, detail: "Not run yet" }));

const WORD: Record<Status, string> = { idle: "Not run", running: "Running", pass: "Passed", warn: "Needs attention", fail: "Failed", info: "For your information" };
const ICON: Record<Status, React.ReactNode> = {
  idle: <Info size={18} aria-hidden />, running: <Loader size={18} aria-hidden className="animate-spin motion-reduce:animate-none" />,
  pass: <CircleCheck size={18} aria-hidden />, warn: <CircleAlert size={18} aria-hidden />, fail: <CircleX size={18} aria-hidden className="text-danger" />, info: <Info size={18} aria-hidden />,
};
const timeout = <T,>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);

async function gatherCandidates(iceServers: RTCIceServer[]): Promise<Array<{ type: string; proto: string }>> {
  const pc = new RTCPeerConnection({ iceServers });
  const found: Array<{ type: string; proto: string }> = [];
  try {
    pc.createDataChannel("diag");
    await new Promise<void>((resolve) => {
      const done = setTimeout(resolve, 6000);
      pc.onicecandidate = (e) => {
        if (!e.candidate) { clearTimeout(done); resolve(); return; }
        const f = e.candidate.candidate.split(" "); // candidate:<id> <comp> <proto> <prio> <ip> <port> typ <type>
        const type = /typ (host|srflx|prflx|relay)/.exec(e.candidate.candidate)?.[1];
        if (type) found.push({ type, proto: (f[2] ?? "").toLowerCase() });
      };
      pc.createOffer().then((o) => pc.setLocalDescription(o)).catch(resolve);
    });
  } finally { pc.close(); }
  return found;
}

export function Diagnostics() {
  const [rows, setRows] = useState<Row[]>(INITIAL);
  const [running, setRunning] = useState(false);
  const [ran, setRan] = useState(false);
  const set = (id: string, status: Status, detail: string) => setRows((r) => r.map((x) => (x.id === id ? { ...x, status, detail } : x)));

  async function run() {
    setRunning(true); setRan(false); setRows(INITIAL.map((r) => ({ ...r, status: "running", detail: "Waiting…" })));

    // 1. browser support
    const missing = [!window.isSecureContext && "a secure (HTTPS) page", typeof navigator.mediaDevices?.getUserMedia !== "function" && "camera and microphone access", typeof RTCPeerConnection === "undefined" && "WebRTC", typeof WebSocket === "undefined" && "WebSockets"].filter(Boolean);
    set("support", missing.length ? "fail" : "pass", missing.length ? `This browser or page lacks: ${missing.join(", ")}.` : `Calls are supported. Screen sharing: ${typeof navigator.mediaDevices?.getDisplayMedia === "function" ? "yes" : "no"}. End-to-end encryption: ${e2eeLikelySupported() ? "yes" : "no"}.`);

    // 2-3. devices
    for (const [id, kind, constraints] of [["camera", "camera", { video: true }], ["mic", "microphone", { audio: true }]] as const) {
      try {
        const s = await timeout(navigator.mediaDevices.getUserMedia(constraints), 15000);
        const label = s.getTracks()[0]?.label || "unnamed device"; s.getTracks().forEach((t) => t.stop());
        set(id, "pass", `Working: ${label}.`);
      } catch (e) {
        const p = describeMediaError(kind, e);
        set(id, p.reason === "device_not_found" ? "warn" : "fail", (e as Error).message === "timeout" ? `Waiting for permission to use the ${kind}. Allow it when your browser asks.` : p.message);
      }
    }

    // 4. our own service
    try {
      const t0 = performance.now(); const r = await timeout(fetch("/api/health", { cache: "no-store" }), 8000); const j = await r.json().catch(() => null);
      const ms = Math.round(performance.now() - t0);
      set("api", r.ok && j?.status === "ok" ? "pass" : r.ok ? "warn" : "fail",
        r.ok ? (j?.status === "ok" ? `Reachable in ${ms} ms.` : `Reachable in ${ms} ms, but the service reports it is ${j?.status}. Calls may fail.`) : "The service reports a problem. Try again in a minute.");
    } catch { set("api", "fail", "Can't reach the service. Check your internet connection."); }

    // 5-7. media server and ICE
    let cfg: Awaited<ReturnType<typeof api.diagnostics>> | null = null;
    try { cfg = await api.diagnostics(); } catch { /* handled below */ }
    if (!cfg) { for (const id of ["signal", "udp", "relay"]) set(id, "fail", "Couldn't load the test configuration."); }
    else {
      try {
        const t0 = performance.now();
        await timeout(fetch(cfg.signalUrl, { mode: "no-cors", cache: "no-store" }), 6000); // opaque response is enough: it proves the host answers
        set("signal", "pass", `Reachable in ${Math.round(performance.now() - t0)} ms. Calls use a secure WebSocket on the same address.`);
      } catch { set("signal", "fail", "Can't reach the media server. A firewall, VPN, school or work network, or a country-level restriction may be blocking calls. Try another network."); }

      const servers: RTCIceServer[] = [];
      if (cfg.stunUrls.length) servers.push({ urls: cfg.stunUrls });
      if (cfg.turn) servers.push({ urls: cfg.turn.urls, username: cfg.turn.username, credential: cfg.turn.credential });
      try {
        const c = await gatherCandidates(servers);
        const n = (type: string, proto?: string) => c.filter((x) => x.type === type && (!proto || x.proto === proto)).length;
        if (!cfg.stunUrls.length) set("udp", "info", `No STUN server is configured for this test, so a public address can't be checked here. ${n("host") ? "Local network candidates were found." : "No local candidates were found: WebRTC may be restricted in this browser."} During calls the media server provides what is needed.`);
        else set("udp", n("srflx", "udp") ? "pass" : "warn", n("srflx", "udp") ? "UDP works: found your public address through STUN." : "No public address found over UDP. UDP may be blocked here, so calls would fall back to TCP or a relay and be less smooth.");
        if (!cfg.turn) set("relay", "info", "No relay (TURN) server is configured for this test. Calls use the media server's own relay when a direct path isn't possible.");
        else set("relay", n("relay") ? "pass" : "fail", n("relay") ? `Relay reachable (${[...new Set(c.filter((x) => x.type === "relay").map((x) => x.proto.toUpperCase()))].join(", ")}). Calls can work even on restrictive networks.` : "Couldn't allocate a relay. On a restrictive network calls may fail.");
      } catch { set("udp", "fail", "The connection test could not run in this browser."); set("relay", "fail", "The connection test could not run in this browser."); }
    }
    setRunning(false); setRan(true);
  }

  const report = ["Meetline diagnostics", `Time (UTC): ${new Date().toISOString()}`, `Browser: ${typeof navigator === "undefined" ? "" : navigator.userAgent}`, "",
    ...rows.map((r) => `${r.label}: ${WORD[r.status]}. ${r.detail}`)].join("\n"); // no IP addresses, names or codes

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" onClick={() => void run()} disabled={running}>{running ? "Running tests…" : ran ? "Run again" : "Run tests"}</Button>
        {ran && <CopyButton text={report} label="Copy report" />}
      </div>
      <ul className="flex flex-col divide-y divide-border rounded-md border border-border" aria-live="polite" data-testid="diag-results">
        {rows.map((r) => (
          <li key={r.id} className="flex gap-3 p-3" data-status={r.status}>
            <span className="mt-0.5">{ICON[r.status]}</span>
            <div><p className="font-medium">{r.label} <span className="text-sm font-normal text-muted">· {WORD[r.status]}</span></p><p className="text-sm text-muted">{r.detail}</p></div>
          </li>
        ))}
      </ul>
      {ran && <p className="text-sm text-muted">The report lists results only. It contains no IP addresses, names or meeting codes, so it&apos;s safe to send to support.</p>}
    </div>
  );
}
