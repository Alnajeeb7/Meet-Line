// The shapes the UI sees. Nothing here imports livekit-client: components never depend on the SDK.
import type { CandidateType, Level } from "./quality";

export type Phase = "idle" | "connecting" | "live" | "reconnecting" | "ended";
export type EndReason = "left" | "removed" | "meeting_ended" | "duplicate" | "connection_failed";
export type Role = "host" | "cohost" | "guest";
export type Source = "camera" | "microphone" | "screen" | "screen_audio";

export interface TrackView {
  /** Changes whenever the underlying media track object changes, so tiles know to re-attach. */
  key: string;
  kind: "video" | "audio";
  source: Source;
  muted: boolean;
  /** Attaches to an element and returns a function that detaches it. */
  attach: (el: HTMLMediaElement) => () => void;
}
export interface ParticipantView {
  identity: string; name: string; role: Role; isLocal: boolean;
  isSpeaking: boolean; lastSpokeAt: number; joinedAt: number;
  micOn: boolean; cameraOn: boolean; screenOn: boolean;
  tracks: TrackView[];
}
export interface ChatMessage { id: string; identity: string; name: string; text: string; at: number; mine: boolean }
export interface QualityView {
  level: Level | "unknown"; rttMs: number | null; lossPct: number | null; jitterMs: number | null;
  kbps: number | null; candidate: CandidateType; resolution: string | null; limitation: "cpu" | "bandwidth" | null;
}
export interface SessionEvent { id: number; kind: "joined" | "left" | "muted_by_host" | "device" | "info" | "reconnected"; text: string }
export interface DeviceProblem { kind: "microphone" | "camera" | "screen"; reason: string; message: string }

export interface SessionSnapshot {
  phase: Phase;
  endReason: EndReason | null;
  local: ParticipantView | null;
  participants: ParticipantView[]; // remote only, in join order
  chat: ChatMessage[];
  quality: QualityView;
  audioBlocked: boolean;
  e2ee: "off" | "on" | "unsupported";
  deviceProblem: DeviceProblem | null;
  events: SessionEvent[];
  connectedAt: number | null;
  firstRemoteAudioAt: number | null;
  activeDevices: { audioinput: string; videoinput: string; audiooutput: string };
}

export type TelemetryEvent =
  | { type: "join"; ms: number }
  | { type: "quality"; rttMs: number; lossPct: number; jitterMs: number; candidate: CandidateType }
  | { type: "reconnect"; kind: "resume" | "full" }
  | { type: "failure"; reason: "permission_denied" | "device_not_found" | "device_in_use" | "connect_failed" | "autoplay_blocked" | "e2ee_unsupported" | "screen_share_failed" };

export interface SessionOptions {
  /** The shared secret for end-to-end encryption, or null for a normal (transport-encrypted) meeting. */
  e2eeKey: string | null;
  maxVideoHeight: 360 | 720;
  /** Support and staging aid: use only relayed (TURN) candidates, to prove calls survive blocked direct paths. */
  forceRelay?: boolean;
  micId?: string; camId?: string; speakerId?: string;
  telemetry?: (e: TelemetryEvent) => void;
}

export interface RtcSession {
  connect(url: string, token: string, initial: { mic: boolean; camera: boolean }): Promise<void>;
  setMic(on: boolean): Promise<void>;
  setCamera(on: boolean): Promise<void>;
  setScreenShare(on: boolean): Promise<void>;
  switchDevice(kind: MediaDeviceKind, id: string): Promise<void>;
  sendChat(text: string): Promise<void>;
  startAudio(): Promise<void>;
  /** Limit which remote cameras are received; the rest are unsubscribed to save CPU and bandwidth. */
  setVisible(identities: ReadonlySet<string>): void;
  subscribe(listener: () => void): () => void;
  snapshot(): SessionSnapshot;
  leave(): Promise<void>;
}
