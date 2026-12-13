// Typed client for our own HTTP API. Same-origin only: the browser adds Origin and cookies itself.
export type ErrorCode = "invalid_input" | "bad_password" | "forbidden" | "not_found" | "meeting_full" | "rate_limited" | "unavailable" | "internal" | "network";
export class ApiError extends Error {
  constructor(public code: ErrorCode, public status: number, message: string) { super(message); }
}
export type Role = "host" | "cohost" | "guest";

export interface Lookup { passwordRequired: boolean; e2ee: boolean; isHost: boolean }
export interface Created { code: string; url: string; e2ee: boolean; limits: { maxParticipants: number; maxMinutes: number; maxVideoHeight: number } }
export interface Admitted {
  status: "admitted"; token: string; serverUrl: string; identity: string; role: Role; displayName: string;
  e2ee: boolean; endsAt: string; limits: { maxVideoHeight: number };
}
export type JoinResponse = Admitted | { status: "waiting" };
export interface RosterEntry { id: string; displayName: string; role: Role; state: "waiting" | "admitted"; connected: boolean }
export interface Roster {
  me: { id: string; role: Role };
  meeting: { locked: boolean; waitingRoom: boolean; e2ee: boolean; maxParticipants: number; endsAt: string; hostPresent: boolean };
  participants: RosterEntry[];
}
export type ModAction = "admit" | "deny" | "remove" | "promote" | "mute";

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method, credentials: "same-origin", cache: "no-store",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch { throw new ApiError("network", 0, "Can't reach the server. Check your connection."); }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.error?.code ?? "internal", res.status, data?.error?.message ?? "Something went wrong.");
  return data as T;
}
const enc = encodeURIComponent;
export const api = {
  create: (b: { mode: "one_to_one" | "group"; password?: string; waitingRoom: boolean; e2ee: boolean }) => call<Created>("POST", "/api/meetings", b),
  lookup: (code: string) => call<Lookup>("GET", `/api/meetings/${enc(code)}`),
  join: (code: string, b: { displayName: string; password?: string }) => call<JoinResponse>("POST", `/api/meetings/${enc(code)}/join`, b),
  roster: (code: string) => call<Roster>("GET", `/api/meetings/${enc(code)}/participants`),
  moderate: (code: string, id: string, action: ModAction) => call<{ ok: true }>("POST", `/api/meetings/${enc(code)}/participants/${enc(id)}/${action}`),
  update: (code: string, b: { locked?: boolean; waitingRoom?: boolean }) => call<{ ok: true }>("PATCH", `/api/meetings/${enc(code)}`, b),
  end: (code: string) => call<{ ok: true }>("POST", `/api/meetings/${enc(code)}/end`),
  diagnostics: () => call<{ signalUrl: string; stunUrls: string[]; turn: { urls: string[]; username: string; credential: string } | null }>("GET", "/api/diagnostics"),
  telemetry: (events: unknown[]) => call<{ ok: true }>("POST", "/api/telemetry", { events }).catch(() => undefined), // best effort
};
