import { isIP } from "node:net";

/** Everyone we cannot attribute shares this bucket. Safe (stricter), never a way to dodge limits. */
export const UNATTRIBUTED = "unattributed";

/** IPv6 clients control a whole /64, so limits key on the prefix. IPv4-mapped IPv6 is treated as IPv4. */
export function normalizeIp(raw: string): string {
  const v = raw.trim().replace(/^\[|\]$/g, "").split("%")[0] ?? "";
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(v);
  const ip = mapped?.[1] ?? v;
  const kind = isIP(ip);
  if (kind === 4) return ip;
  if (kind !== 6) return UNATTRIBUTED;
  const [head = "", tail = ""] = ip.toLowerCase().split("::");
  const a = head ? head.split(":") : [];
  const b = ip.includes("::") && tail ? tail.split(":") : [];
  const groups = ip.includes("::") ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b] : a;
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

/**
 * The only trusted source of a client address is the header your own reverse proxy or CDN writes.
 * For list headers (X-Forwarded-For) with N trusted proxies, the client is the Nth entry from the right:
 * entries further left were supplied by the client and may be forged.
 */
export function pickClientIp(get: (name: string) => string | null, opts: { header?: string; hops: number }): string {
  if (!opts.header) return UNATTRIBUTED;
  const value = get(opts.header);
  if (!value) return UNATTRIBUTED;
  const parts = value.split(",").map((x) => x.trim()).filter(Boolean);
  const chosen = parts[parts.length - opts.hops];
  return chosen ? normalizeIp(chosen) : UNATTRIBUTED;
}
