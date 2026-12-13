"use client";
import { useEffect, useRef } from "react";
import { Mic, MicOff, MonitorUp } from "lucide-react";
import { Badge, cx } from "@/components/ui";
import type { ParticipantView, Role, TrackView } from "@/features/rtc/types";

export const roleLabel: Record<Role, string> = { host: "Host", cohost: "Co-host", guest: "Guest" };

function VideoEl({ track, mirror, fit }: { track: TrackView; mirror?: boolean; fit?: "contain" | "cover" }) {
  const ref = useRef<HTMLVideoElement>(null);
  const latest = useRef(track);
  useEffect(() => { latest.current = track; });
  // Re-attach only when the underlying media track changes. Snapshots are rebuilt often; their view objects are not stable.
  useEffect(() => { const el = ref.current; return el ? latest.current.attach(el) : undefined; }, [track.key]);
  return <video ref={ref} autoPlay playsInline muted className={cx("h-full w-full", mirror && "mirror", fit === "contain" ? "object-contain" : "object-cover")} />;
}

export function Avatar({ name, size = "lg" }: { name: string; size?: "sm" | "lg" }) {
  return (
    <span aria-hidden className={cx("grid shrink-0 place-items-center rounded-full bg-surface font-semibold text-fg", size === "lg" ? "h-20 w-20 text-3xl" : "h-8 w-8 text-sm")}>
      {([...name.trim()][0] ?? "?").toUpperCase()}
    </span>
  );
}

export function SpeakingIcon() {
  return (
    <span aria-hidden className="flex h-3.5 items-end gap-0.5">
      {[0, 1, 2].map((i) => <span key={i} className="speaking-bar block h-full w-0.5 rounded-full bg-accent" />)}
    </span>
  );
}

/** One participant's camera, or their shared screen. Names are untrusted text: rendered as text, direction auto-detected. */
export function Tile({ p, source = "camera", className }: { p: ParticipantView; source?: "camera" | "screen"; className?: string }) {
  const isScreen = source === "screen";
  const track = p.tracks.find((t) => t.source === source && !t.muted);
  const echo = isScreen && p.isLocal; // never mirror your own screen back at yourself
  const label = `${p.name}${p.isLocal ? " (you)" : ""}${isScreen ? ", screen" : ""}`;
  return (
    <div role="group" aria-label={label} data-screen={isScreen} data-remote-video={!p.isLocal && !!track}
      className={cx("tile relative min-h-0 overflow-hidden rounded-md bg-raised", p.isSpeaking && !isScreen ? "border-2 border-accent" : "border border-border", className)}>
      {track && !echo ? <VideoEl track={track} mirror={p.isLocal && !isScreen} fit={isScreen ? "contain" : "cover"} />
        : <div className="grid h-full w-full place-items-center">
            <div className="flex flex-col items-center gap-2 px-3 text-center text-muted">
              {echo ? <MonitorUp aria-hidden size={36} /> : <Avatar name={p.name} />}
              <span className="text-sm">{echo ? "You're sharing your screen" : "Camera is off"}</span>
            </div>
          </div>}
      <div className="absolute inset-x-0 bottom-0 flex items-center gap-2 bg-black/70 px-2.5 py-1.5 text-sm text-white">
        {isScreen ? <MonitorUp aria-hidden size={16} /> : p.micOn ? <Mic aria-hidden size={16} /> : <MicOff aria-hidden size={16} />}
        <span dir="auto" className="min-w-0 truncate [unicode-bidi:plaintext]">{p.name}{p.isLocal && " (You)"}{isScreen && " · screen"}</span>
        {!isScreen && !p.micOn && <span className="text-xs">Muted</span>}
        {!isScreen && <span className="ms-auto flex items-center gap-1.5">{p.isSpeaking && <><SpeakingIcon /><span className="sr-only">Speaking</span></>}<Badge tone={p.role} onVideo>{roleLabel[p.role]}</Badge></span>}
      </div>
    </div>
  );
}
