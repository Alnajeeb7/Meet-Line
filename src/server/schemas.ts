import { z } from "zod";

// Control characters and bidi embedding/override characters are removed so a name cannot spoof layout or labels.
const displayName = z
  .string()
  .transform((s) => s.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e]/g, "").replace(/\s+/g, " ").trim())
  .pipe(z.string().min(1, "Enter a name").max(40, "Use 40 characters or fewer"));

export const createBody = z.strictObject({
  mode: z.enum(["one_to_one", "group"]).default("group"),
  password: z.string().min(4).max(128).optional(),
  waitingRoom: z.boolean().default(true),
  e2ee: z.boolean().default(false),
});
export const joinBody = z.strictObject({ displayName, password: z.string().max(128).optional() });
export const patchBody = z
  .strictObject({ locked: z.boolean().optional(), waitingRoom: z.boolean().optional() })
  .refine((b) => b.locked !== undefined || b.waitingRoom !== undefined, "nothing to change");

export const ACTIONS = ["admit", "deny", "remove", "promote", "mute"] as const;

const num = z.number().finite().min(0).max(1_000_000);
export const telemetryBody = z.strictObject({
  events: z.array(z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("join"), ms: num }),
    z.strictObject({
      type: z.literal("quality"), rttMs: num, lossPct: z.number().min(0).max(100), jitterMs: num,
      candidate: z.enum(["host", "srflx", "prflx", "relay", "unknown"]),
    }),
    z.strictObject({ type: z.literal("reconnect"), kind: z.enum(["resume", "full"]) }),
    z.strictObject({
      type: z.literal("failure"),
      reason: z.enum(["permission_denied", "device_not_found", "device_in_use", "connect_failed", "autoplay_blocked", "e2ee_unsupported", "screen_share_failed"]),
    }),
  ])).max(20),
});
