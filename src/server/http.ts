import type { z } from "zod";
import { CODE_PATTERN } from "./meeting-code";
import { config } from "./config";
import { pickClientIp } from "./client-ip";
import { errFields, log } from "./logger";
import { inc } from "./metrics";
import type { ErrorCode, SecretsFor } from "./use-cases";

export type ApiErrorCode = ErrorCode | "invalid_input" | "unavailable" | "internal";
const STATUS: Record<ApiErrorCode, number> = {
  invalid_input: 400, bad_password: 401, forbidden: 403, not_found: 404,
  meeting_full: 409, rate_limited: 429, unavailable: 503, internal: 500,
};
const MESSAGE: Record<ApiErrorCode, string> = {
  invalid_input: "Some details are missing or not valid.",
  bad_password: "That password isn't right.",
  forbidden: "You can't do that in this meeting.",
  not_found: "This meeting doesn't exist or has ended.",
  meeting_full: "This meeting is full.",
  rate_limited: "Too many attempts. Please wait a moment and try again.",
  unavailable: "The service is temporarily unavailable. Please try again in a moment.",
  internal: "Something went wrong on our side.",
};

export function json(data: unknown, init: { status?: number; cookies?: string[]; headers?: Record<string, string> } = {}): Response {
  const h = new Headers({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...init.headers });
  for (const c of init.cookies ?? []) h.append("set-cookie", c);
  return new Response(JSON.stringify(data), { status: init.status ?? 200, headers: h });
}
export const fail = (code: ApiErrorCode): Response =>
  json({ error: { code, message: MESSAGE[code] } }, { status: STATUS[code], headers: code === "rate_limited" ? { "retry-after": "30" } : {} });

export const clientIp = (req: Request): string => {
  const c = config();
  return pickClientIp((n) => req.headers.get(n), { header: c.TRUSTED_IP_HEADER?.toLowerCase(), hops: c.TRUSTED_PROXY_HOPS });
};

/** CSRF: SameSite=Lax cookies plus an exact Origin match on every state-changing request. */
export const originOk = (req: Request): boolean => req.headers.get("origin") === config().APP_ORIGIN;

const MAX_BODY = 4096;
export async function readBody<S extends z.ZodType>(req: Request, schema: S): Promise<z.infer<S> | null> {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return null;
  const text = await req.text();
  if (text.length > MAX_BODY) return null;
  let raw: unknown = {};
  try { raw = text ? JSON.parse(text) : {}; } catch { return null; }
  const parsed = schema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export const validCode = (code: string) => CODE_PATTERN.test(code);
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---- cookies: host_<meetingId> proves "I created this meeting"; rejoin_<meetingId> proves "I am this participant".
const COOKIE_MAX_AGE = 2 * 24 * 3600; // a meeting can be created, then run for up to 24 h a day later
function parseCookies(header: string | null): Map<string, string> {
  const jar = new Map<string, string>();
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) jar.set(part.slice(0, i).trim(), part.slice(i + 1).trim());
  }
  return jar;
}
export function secretsFrom(req: Request): SecretsFor {
  const jar = parseCookies(req.headers.get("cookie"));
  return (id) => ({ hostSecret: jar.get(`host_${id}`), rejoinSecret: jar.get(`rejoin_${id}`) });
}
export function setCookie(name: string, value: string): string {
  const secure = config().APP_ORIGIN.startsWith("https:");
  return `${name}=${value}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_MAX_AGE}${secure ? "; Secure" : ""}`;
}

// Postgres, Redis (ioredis) and network failures. Anything matching is "a dependency is down" (503), not "we have a bug" (500).
const DEPENDENCY = /ECONN|ETIMEDOUT|ENOTFOUND|EPIPE|connection|Connection is closed|MaxRetries|timeout|too many clients|Stream isn't writeable|enableOfflineQueue|terminating connection|the database system is/i;

/** Wraps a handler: CSRF check, client IP, request id, and uniform handling of unexpected failures (fail closed). */
export async function guarded(
  req: Request,
  o: { name: string; csrf: boolean },
  fn: (ip: string) => Promise<Response>,
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 8);
  try {
    if (o.csrf && !originOk(req)) { inc("http_rejected_total", { reason: "origin" }); return fail("forbidden"); }
    const res = await fn(clientIp(req));
    res.headers.set("x-request-id", requestId);
    return res;
  } catch (e) {
    const dependency = DEPENDENCY.test(String((e as Error)?.message ?? e)) || DEPENDENCY.test(String((e as Error)?.name ?? ""));
    log.error("request failed", { route: o.name, requestId, kind: dependency ? "dependency" : "internal", ...errFields(e) });
    inc("http_errors_total", { route: o.name, kind: dependency ? "dependency" : "internal" });
    const res = fail(dependency ? "unavailable" : "internal");
    res.headers.set("x-request-id", requestId);
    return res;
  }
}
