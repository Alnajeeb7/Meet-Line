import { z } from "zod";

// Secrets come from environment variables and are validated once, at startup (instrumentation.ts).
const schema = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  /** Server-to-server URL of LiveKit. ws(s):// or http(s):// are both accepted. */
  LIVEKIT_URL: z.string().regex(/^(wss?|https?):\/\/.+/, "must start with ws://, wss://, http:// or https://"),
  /** What browsers connect to, when it differs from LIVEKIT_URL (for example a private address server-side). */
  LIVEKIT_PUBLIC_URL: z.string().regex(/^(wss?|https?):\/\/.+/).optional(),
  LIVEKIT_API_KEY: z.string().min(1),
  LIVEKIT_API_SECRET: z.string().min(32, "LiveKit requires an API secret of at least 32 characters"),
  /** Exact public origin of the web app, for example https://meet.example.com. Used for CSRF checks and invite links. */
  APP_ORIGIN: z.url(),
  /**
   * Header your trusted reverse proxy or CDN sets with the real client IP, for example "cf-connecting-ip" or "x-forwarded-for".
   * Leave unset when the app is directly exposed: client-sent headers are then ignored entirely.
   */
  TRUSTED_IP_HEADER: z.string().optional(),
  /** For list headers such as X-Forwarded-For: how many trusted proxies append to it. */
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(1).max(5).default(1),
  /**
   * Local testing only. Without TRUSTED_IP_HEADER every client shares ONE rate-limit bucket (safe but crude).
   * Production refuses to start in that state unless this is set to "true".
   */
  INSECURE_SHARED_IP_BUCKET: z.enum(["true", "false"]).default("false"),
  METRICS_TOKEN: z.string().min(16).optional(),
  CONTACT_EMAIL: z.email().optional(),
  RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  /** Optional: a separate STUN/TURN service used only by the diagnostics page. LiveKit supplies its own relay in calls. */
  DIAG_STUN_URLS: z.string().optional(),
  DIAG_TURN_URLS: z.string().optional(),
  DIAG_TURN_SECRET: z.string().min(16).optional(),
});
export type Config = z.infer<typeof schema> & { livekitHttpUrl: string; livekitPublicWsUrl: string };

/** Pure: validates an environment object. Throws one error listing every problem. */
export function parseConfig(env: Record<string, string | undefined>, nodeEnv = env.NODE_ENV): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join(".") || "(env)"}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment configuration:\n${lines}`);
  }
  const e = parsed.data;
  if (nodeEnv === "production" && !e.TRUSTED_IP_HEADER && e.INSECURE_SHARED_IP_BUCKET !== "true") {
    throw new Error(
      "Invalid environment configuration:\n  - TRUSTED_IP_HEADER: not set. Per-IP rate limits (password attempts, joins) cannot be trusted without it.\n" +
      "    Set it to the header your reverse proxy or CDN overwrites with the real client IP (for example cf-connecting-ip, or x-forwarded-for behind one proxy).\n" +
      "    For local testing only, set INSECURE_SHARED_IP_BUCKET=true.");
  }
  const strip = (u: string) => u.replace(/\/+$/, "");
  return {
    ...e,
    APP_ORIGIN: new URL(e.APP_ORIGIN).origin,
    livekitHttpUrl: strip(e.LIVEKIT_URL).replace(/^ws/, "http"),
    livekitPublicWsUrl: strip(e.LIVEKIT_PUBLIC_URL ?? e.LIVEKIT_URL).replace(/^http/, "ws"),
  };
}

let cached: Config | undefined;
export function config(): Config {
  return (cached ??= parseConfig(process.env));
}
