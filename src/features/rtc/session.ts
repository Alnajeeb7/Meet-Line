"use client";
// The ONLY file in the app that imports livekit-client (architecture section 5).
import {
  DisconnectReason, ExternalE2EEKeyProvider, Room, RoomEvent, Track, VideoPresets, isE2EESupported,
  type Participant, type TrackPublication,
} from "livekit-client";
import { LevelSmoother, assess, parseStats, type CandidateType, type InboundSample, type Level } from "./quality";
import type {
  ChatMessage, EndReason, ParticipantView, QualityView, Role, RtcSession, SessionEvent, SessionOptions,
  SessionSnapshot, TrackView, DeviceProblem, Phase,
} from "./types";

const SAMPLE_MS = 3_000;
const TELEMETRY_MS = 30_000;
const CHAT_MAX = 2_000;
const CHAT_OUT = { count: 5, windowMs: 5_000 };   // sending: 5 messages per 5 s
const CHAT_IN = { count: 10, windowMs: 10_000 };  // receiving: a sender above 10 per 10 s is ignored

export class E2eeUnsupportedError extends Error { constructor() { super("This browser cannot join end-to-end encrypted meetings."); } }

const roleOf = (metadata?: string): Role => {
  try { const r = JSON.parse(metadata || "{}").role; return r === "host" || r === "cohost" ? r : "guest"; } catch { return "guest"; }
};
const EMPTY_QUALITY: QualityView = { level: "unknown", rttMs: null, lossPct: null, jitterMs: null, kbps: null, candidate: "unknown", resolution: null, limitation: null };

export const EMPTY_SNAPSHOT: SessionSnapshot = {
  phase: "idle", endReason: null, local: null, participants: [], chat: [], quality: EMPTY_QUALITY, audioBlocked: false,
  e2ee: "off", deviceProblem: null, events: [], connectedAt: null, firstRemoteAudioAt: null,
  activeDevices: { audioinput: "", videoinput: "", audiooutput: "" },
};

export function describeDeviceError(kind: "microphone" | "camera", err: unknown): DeviceProblem {
  const name = (err as { name?: string })?.name ?? "";
  if (/NotAllowed|PermissionDenied|Security/i.test(name))
    return { kind, reason: "permission_denied", message: `Your browser is blocking the ${kind}. Allow access from the address bar, then try again.` };
  if (/NotFound|Overconstrained|DevicesNotFound/i.test(name))
    return { kind, reason: "device_not_found", message: `No ${kind} was found. Plug one in or pick another device.` };
  if (/NotReadable|Abort|TrackStart/i.test(name))
    return { kind, reason: "device_in_use", message: `The ${kind} is being used by another app. Close it and try again.` };
  return { kind, reason: "other", message: `The ${kind} could not be started.` };
}

class LiveKitSession implements RtcSession {
  private room: Room;
  private keyProvider: ExternalE2EEKeyProvider | null = null;
  private listeners = new Set<() => void>();
  private snap: SessionSnapshot = EMPTY_SNAPSHOT;
  private scheduled = false;

  private phase: Phase = "idle";
  private endReason: EndReason | null = null;
  private leaving = false;
  private events: SessionEvent[] = [];
  private eventSeq = 0;
  private chat: ChatMessage[] = [];
  private chatOut: number[] = [];
  private chatIn = new Map<string, number[]>();
  private deviceProblem: DeviceProblem | null = null;
  private audioBlocked = false;
  private e2ee: SessionSnapshot["e2ee"] = "off";
  private connectedAt: number | null = null;
  private firstRemoteAudioAt: number | null = null;
  private quality: QualityView = EMPTY_QUALITY;
  private smoother = new LevelSmoother();
  private prev = new Map<string, InboundSample>();
  private timers: ReturnType<typeof setInterval>[] = [];
  private audioEls = new Map<string, HTMLAudioElement>();
  private objIds = new WeakMap<object, number>();
  private objSeq = 0;
  private lastSpoke = new Map<string, number>();
  private joinedAt = new Map<string, number>();
  private visible: ReadonlySet<string> | null = null;
  private lastMicIntent = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private sawFullReconnect = false;
  private sampling = false;
  private lastEncryptionNotice = 0;

  constructor(private opts: SessionOptions) {
    const preset = opts.maxVideoHeight <= 360 ? VideoPresets.h360 : VideoPresets.h720;
    let encryption: { keyProvider: ExternalE2EEKeyProvider; worker: Worker } | undefined;
    if (opts.e2eeKey) {
      if (!isE2EESupported()) { this.e2ee = "unsupported"; throw new E2eeUnsupportedError(); }
      this.keyProvider = new ExternalE2EEKeyProvider();
      encryption = { keyProvider: this.keyProvider, worker: new Worker(new URL("livekit-client/e2ee-worker", import.meta.url)) };
    }
    this.room = new Room({
      adaptiveStream: true,      // stop sending pixels nobody can see
      dynacast: true,
      disconnectOnPageLeave: true,
      videoCaptureDefaults: { deviceId: opts.camId || undefined, resolution: preset.resolution },
      audioCaptureDefaults: { deviceId: opts.micId || undefined, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      audioOutput: { deviceId: opts.speakerId || undefined },
      publishDefaults: { simulcast: true, videoCodec: "vp8", dtx: true }, // VP8: the compatibility baseline
      ...(encryption ? { encryption } : {}),
    });
    this.wire();
    this.snap = this.build();
  }

  // ------------------------------------------------------------------ public API
  subscribe = (l: () => void) => { this.listeners.add(l); return () => { this.listeners.delete(l); }; };
  snapshot = () => this.snap;

  async connect(url: string, token: string, initial: { mic: boolean; camera: boolean }) {
    this.phase = "connecting"; this.touch();
    try {
      if (this.keyProvider) {
        await this.keyProvider.setKey(this.opts.e2eeKey as string);
        await this.room.setE2EEEnabled(true);
        this.e2ee = "on";
      }
      await this.room.connect(url, token, { autoSubscribe: true, ...(this.opts.forceRelay ? { rtcConfig: { iceTransportPolicy: "relay" } } : {}) });
    } catch (e) {
      this.phase = "ended"; this.endReason = "connection_failed"; this.touch();
      this.opts.telemetry?.({ type: "failure", reason: "connect_failed" });
      throw e;
    }
    this.connectedAt = Date.now(); this.phase = "live";
    this.timers.push(setInterval(() => void this.sample(), SAMPLE_MS), setInterval(() => this.telemetryTick(), TELEMETRY_MS));
    this.touch();
    // Publishing is best effort: someone with no camera, or a blocked microphone, can still join and listen.
    await Promise.all([initial.mic && this.enable("microphone", true), initial.camera && this.enable("camera", true)]);
  }

  async setMic(on: boolean) { this.lastMicIntent = Date.now(); await this.enable("microphone", on); }
  async setCamera(on: boolean) { await this.enable("camera", on); }

  async setScreenShare(on: boolean) {
    try {
      await this.room.localParticipant.setScreenShareEnabled(on, on ? { audio: true, contentHint: "detail" } : undefined);
      this.deviceProblem = null;
    } catch (e) {
      // Closing the picker is a normal choice, not an error.
      if (!/NotAllowed|Abort/i.test((e as { name?: string })?.name ?? "")) {
        this.deviceProblem = { kind: "screen", reason: "other", message: "Screen sharing could not start in this browser." };
        this.opts.telemetry?.({ type: "failure", reason: "screen_share_failed" });
      }
    }
    this.touch();
  }

  async switchDevice(kind: MediaDeviceKind, id: string) {
    if (kind === "audiooutput" && !("setSinkId" in HTMLMediaElement.prototype)) return;
    try { await this.room.switchActiveDevice(kind, id); this.deviceProblem = null; }
    catch (e) {
      if (kind !== "audiooutput") this.deviceProblem = describeDeviceError(kind === "audioinput" ? "microphone" : "camera", e);
    }
    this.touch();
  }

  async sendChat(raw: string) {
    const text = raw.trim().slice(0, CHAT_MAX);
    if (!text) return;
    const now = Date.now();
    this.chatOut = this.chatOut.filter((t) => now - t < CHAT_OUT.windowMs);
    if (this.chatOut.length >= CHAT_OUT.count) throw new Error("You're sending messages too quickly. Wait a few seconds.");
    this.chatOut.push(now);
    await this.room.localParticipant.sendText(text, { topic: "chat" });
    this.pushChat({ id: crypto.randomUUID(), identity: this.room.localParticipant.identity, name: this.room.localParticipant.name || "You", text, at: now, mine: true });
  }

  async startAudio() { await this.room.startAudio(); this.audioBlocked = !this.room.canPlaybackAudio; this.touch(); }

  setVisible(ids: ReadonlySet<string>) { this.visible = ids; this.applyVisibility(); }

  async leave() {
    this.leaving = true;
    await this.room.disconnect().catch(() => undefined);
    if (this.phase !== "ended") { this.endReason = "left"; this.phase = "ended"; this.cleanup(); this.touch(); }
  }

  // ------------------------------------------------------------------ internals
  private async enable(kind: "microphone" | "camera", on: boolean) {
    const lp = this.room.localParticipant;
    try {
      if (kind === "microphone") await lp.setMicrophoneEnabled(on); else await lp.setCameraEnabled(on);
      if (on && this.deviceProblem?.kind === kind) this.deviceProblem = null;
    } catch (e) {
      const problem = describeDeviceError(kind, e);
      this.deviceProblem = problem;
      if (problem.reason === "permission_denied" || problem.reason === "device_not_found" || problem.reason === "device_in_use")
        this.opts.telemetry?.({ type: "failure", reason: problem.reason });
    }
    this.touch();
  }

  private idOf(o: object) { let n = this.objIds.get(o); if (!n) { n = ++this.objSeq; this.objIds.set(o, n); } return n; }
  private pushEvent(kind: SessionEvent["kind"], text: string) {
    this.events = [...this.events.slice(-29), { id: ++this.eventSeq, kind, text }];
  }
  private pushChat(m: ChatMessage) { this.chat = [...this.chat.slice(-199), m]; this.touch(); }

  private applyVisibility() {
    if (!this.visible) return;
    for (const p of this.room.remoteParticipants.values()) {
      const want = this.visible.has(p.identity);
      for (const pub of p.videoTrackPublications.values())
        if (pub.source === Track.Source.Camera && pub.isSubscribed !== want) pub.setSubscribed(want);
    }
  }

  private wire() {
    const r = this.room;
    const touch = () => this.touch();
    // SignalReconnecting: only the signalling socket dropped and media usually keeps flowing, so wait a moment
    // before alarming anyone. Reconnecting: the media path itself is being rebuilt, so say so immediately.
    r.on(RoomEvent.SignalReconnecting, () => this.markReconnecting(2_500));
    r.on(RoomEvent.Reconnecting, () => { this.sawFullReconnect = true; this.markReconnecting(0); });
    r.on(RoomEvent.Reconnected, () => this.markLive());
    r.on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
      this.endReason = this.leaving ? "left" : this.mapReason(reason);
      this.phase = "ended"; this.cleanup(); this.touch();
    });
    r.on(RoomEvent.ParticipantConnected, (p) => {
      this.joinedAt.set(p.identity, Date.now()); this.pushEvent("joined", `${p.name || "Someone"} joined`); this.touch();
    });
    r.on(RoomEvent.ParticipantDisconnected, (p) => { this.pushEvent("left", `${p.name || "Someone"} left`); this.touch(); });
    r.on(RoomEvent.TrackPublished, () => { this.applyVisibility(); this.touch(); });
    r.on(RoomEvent.TrackSubscribed, (track, _pub, participant) => {
      if (track.kind === Track.Kind.Audio) {
        const el = document.createElement("audio");
        el.autoplay = true; el.setAttribute("playsinline", ""); el.style.display = "none";
        document.body.appendChild(el); track.attach(el);
        this.audioEls.set(track.sid ?? String(this.idOf(track)), el);
        if (!this.firstRemoteAudioAt && !participant.isLocal) this.firstRemoteAudioAt = Date.now();
      }
      this.touch();
    });
    r.on(RoomEvent.TrackUnsubscribed, (track) => {
      const id = track.sid ?? String(this.idOf(track));
      const el = this.audioEls.get(id);
      if (el) { track.detach(el); el.remove(); this.audioEls.delete(id); }
      this.touch();
    });
    r.on(RoomEvent.TrackMuted, (pub, participant) => {
      // A server-side mute arrives as a mute we did not ask for.
      if (participant.isLocal && pub.source === Track.Source.Microphone && Date.now() - this.lastMicIntent > 1_500)
        this.pushEvent("muted_by_host", "A host muted your microphone. Unmute when you're ready to speak.");
      this.touch();
    });
    for (const ev of [RoomEvent.TrackUnmuted, RoomEvent.TrackUnpublished, RoomEvent.LocalTrackPublished, RoomEvent.LocalTrackUnpublished,
      RoomEvent.ParticipantMetadataChanged, RoomEvent.ParticipantNameChanged, RoomEvent.ConnectionQualityChanged, RoomEvent.TrackSubscriptionFailed] as const)
      r.on(ev as RoomEvent.TrackUnmuted, touch);
    r.on(RoomEvent.ActiveSpeakersChanged, (speakers) => { const now = Date.now(); for (const s of speakers) this.lastSpoke.set(s.identity, now); this.touch(); });
    r.on(RoomEvent.ActiveDeviceChanged, touch);
    r.on(RoomEvent.MediaDevicesChanged, touch);
    r.on(RoomEvent.AudioPlaybackStatusChanged, () => {
      const blocked = !r.canPlaybackAudio;
      if (blocked && !this.audioBlocked) this.opts.telemetry?.({ type: "failure", reason: "autoplay_blocked" });
      this.audioBlocked = blocked; this.touch();
    });
    r.on(RoomEvent.MediaDevicesError, (err, kind) => {
      const k = kind === "audioinput" ? "microphone" : kind === "videoinput" ? "camera" : null;
      if (k) { this.deviceProblem = describeDeviceError(k, err); this.touch(); }
    });
    r.on(RoomEvent.EncryptionError, () => {
      // The SDK raises this for every undecryptable frame: tell the person once in a while, not constantly.
      if (Date.now() - this.lastEncryptionNotice < 30_000) return;
      this.lastEncryptionNotice = Date.now();
      this.pushEvent("info", "Some media could not be decrypted. Check that you have the right key."); this.touch();
    });

    r.registerTextStreamHandler("chat", async (reader, info) => {
      try {
        const text = (await reader.readAll()).slice(0, CHAT_MAX);
        const now = Date.now();
        const recent = (this.chatIn.get(info.identity) ?? []).filter((t) => now - t < CHAT_IN.windowMs);
        if (recent.length >= CHAT_IN.count) { this.chatIn.set(info.identity, recent); return; } // flooding: drop
        recent.push(now); this.chatIn.set(info.identity, recent);
        const sender = r.remoteParticipants.get(info.identity);
        this.pushChat({ id: crypto.randomUUID(), identity: info.identity, name: sender?.name || "Guest", text, at: now, mine: false });
      } catch { /* an unreadable stream (for example a wrong E2EE key) is dropped */ }
    });
  }

  private mapReason(reason?: DisconnectReason): EndReason {
    switch (reason) {
      case DisconnectReason.PARTICIPANT_REMOVED: return "removed";
      case DisconnectReason.ROOM_DELETED: return "meeting_ended";
      case DisconnectReason.DUPLICATE_IDENTITY: return "duplicate";
      case DisconnectReason.CLIENT_INITIATED: return "left";
      default: return "connection_failed";
    }
  }

  private markReconnecting(afterMs: number) {
    if (this.phase !== "live") return;
    if (afterMs === 0) { if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; } this.phase = "reconnecting"; this.touch(); return; }
    this.reconnectTimer ??= setTimeout(() => { this.reconnectTimer = null; if (this.phase === "live") { this.phase = "reconnecting"; this.touch(); } }, afterMs);
  }
  private markLive() {
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    const wasShown = this.phase === "reconnecting";
    if (wasShown) { this.phase = "live"; this.pushEvent("reconnected", "Back online"); }
    this.opts.telemetry?.({ type: "reconnect", kind: this.sawFullReconnect ? "full" : "resume" });
    this.sawFullReconnect = false;
    this.touch();
  }

  private cleanup() {
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    this.timers.forEach(clearInterval); this.timers = [];
    for (const el of this.audioEls.values()) { el.srcObject = null; el.remove(); }
    this.audioEls.clear();
  }

  private trackView(pub: TrackPublication): TrackView | null {
    const t = pub.track;
    if (!t || t.kind !== Track.Kind.Video) return null; // remote audio is played by the session itself
    const source = pub.source === Track.Source.Camera ? "camera" : pub.source === Track.Source.ScreenShare ? "screen" : null;
    if (!source) return null;
    return {
      key: `${pub.trackSid}:${this.idOf(t)}`, kind: "video", source, muted: pub.isMuted,
      attach: (el) => { t.attach(el); return () => { t.detach(el); }; },
    };
  }

  private participantView(p: Participant, isLocal: boolean): ParticipantView {
    const mic = p.getTrackPublication(Track.Source.Microphone);
    const cam = p.getTrackPublication(Track.Source.Camera);
    const scr = p.getTrackPublication(Track.Source.ScreenShare);
    return {
      identity: p.identity, name: p.name || "Guest", role: roleOf(p.metadata), isLocal,
      isSpeaking: p.isSpeaking, lastSpokeAt: this.lastSpoke.get(p.identity) ?? 0, joinedAt: this.joinedAt.get(p.identity) ?? 0,
      micOn: !!mic && !mic.isMuted, cameraOn: !!cam && !cam.isMuted, screenOn: !!scr,
      tracks: [...p.trackPublications.values()].map((pub) => this.trackView(pub)).filter((v): v is TrackView => v !== null),
    };
  }

  private build(): SessionSnapshot {
    const r = this.room;
    const live = this.phase !== "idle" && !!r.localParticipant.identity;
    const remote = [...r.remoteParticipants.values()].map((p) => {
      if (!this.joinedAt.has(p.identity)) this.joinedAt.set(p.identity, p.joinedAt?.getTime() ?? Date.now());
      return this.participantView(p, false);
    }).sort((a, b) => a.joinedAt - b.joinedAt);
    return {
      phase: this.phase, endReason: this.endReason,
      local: live ? this.participantView(r.localParticipant, true) : null,
      participants: remote, chat: this.chat, quality: this.quality, audioBlocked: this.audioBlocked,
      e2ee: this.e2ee, deviceProblem: this.deviceProblem, events: this.events,
      connectedAt: this.connectedAt, firstRemoteAudioAt: this.firstRemoteAudioAt,
      activeDevices: {
        audioinput: r.getActiveDevice("audioinput") ?? "", videoinput: r.getActiveDevice("videoinput") ?? "",
        audiooutput: r.getActiveDevice("audiooutput") ?? "",
      },
    };
  }

  /** Coalesces bursts of SDK events into one snapshot replacement per tick. */
  private touch() {
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => { this.scheduled = false; this.snap = this.build(); this.listeners.forEach((l) => l()); });
  }

  // ------------------------------------------------------------------ quality sampling
  private async sample() {
    if (this.phase !== "live" || this.sampling) return;
    this.sampling = true;
    try {
      const now = Date.now();
      type Source = { key: string; remote: boolean; track: { getRTCStatsReport?: () => Promise<RTCStatsReport | undefined> } };
      const sources: Source[] = [];
      for (const p of this.room.remoteParticipants.values())
        for (const pub of p.trackPublications.values()) if (pub.track) sources.push({ key: `${pub.trackSid}`, remote: true, track: pub.track as Source["track"] });
      for (const src of [Track.Source.Camera, Track.Source.Microphone]) {
        const t = this.room.localParticipant.getTrackPublication(src)?.track;
        if (t) sources.push({ key: `local-${src}`, remote: false, track: t as Source["track"] });
      }

      let rtt: number | null = null, jitter: number | null = null, candidate: CandidateType = "unknown";
      let worst: Level | null = null, kbps = 0, loss: number | null = null, res: string | null = null, limitation: "cpu" | "bandwidth" | null = null;
      let bestPixels = 0;
      const results = await Promise.all(sources.map(async (s) => {
        try { const rep = await s.track.getRTCStatsReport?.(); return rep ? { s, parsed: parseStats([...rep.values()] as never, now) } : null; } catch { return null; }
      }));
      const rank: Record<Level, number> = { good: 0, fair: 1, poor: 2 };
      for (const x of results) {
        if (!x) continue;
        const { s, parsed } = x;
        rtt = rtt ?? parsed.rttMs; if (parsed.candidate !== "unknown") candidate = parsed.candidate;
        if (parsed.jitterMs !== null) jitter = Math.max(jitter ?? 0, parsed.jitterMs);
        if (parsed.outbound?.limitation) limitation = parsed.outbound.limitation;
        if (parsed.inboundVideo && parsed.inboundVideo.width * parsed.inboundVideo.height > bestPixels) {
          bestPixels = parsed.inboundVideo.width * parsed.inboundVideo.height; res = `${parsed.inboundVideo.width}×${parsed.inboundVideo.height}`;
        }
        if (!s.remote) continue;
        for (const inb of parsed.inbound) {
          const k = `${s.key}:${inb.id}`, before = this.prev.get(k);
          this.prev.set(k, inb);
          const q = before ? assess(before, inb, rtt ?? 0) : null;
          if (!q) continue;
          kbps += q.kbps; loss = Math.max(loss ?? 0, q.lossPct);
          if (!worst || rank[q.level] > rank[worst]) worst = q.level;
        }
      }
      if (!worst && rtt !== null) worst = rtt > 400 ? "poor" : rtt > 200 ? "fair" : "good"; // alone in the call: RTT only
      const level = worst ? this.smoother.push(worst) : "unknown";
      this.quality = {
        level, rttMs: rtt === null ? null : Math.round(rtt), lossPct: loss === null ? null : Math.round(loss * 10) / 10,
        jitterMs: jitter === null ? null : Math.round(jitter), kbps: Math.round(kbps) || null, candidate, resolution: res, limitation,
      };
      this.touch();
    } finally { this.sampling = false; }
  }

  private telemetryTick() {
    const q = this.quality;
    if (q.level === "unknown" || q.rttMs === null) return;
    this.opts.telemetry?.({ type: "quality", rttMs: q.rttMs, lossPct: q.lossPct ?? 0, jitterMs: q.jitterMs ?? 0, candidate: q.candidate });
  }
}

export function createSession(opts: SessionOptions): RtcSession { return new LiveKitSession(opts); }
