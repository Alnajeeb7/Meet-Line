import { config } from "@/server/config";
import { container } from "@/server/container";
import { fail, guarded, json } from "@/server/http";
import { turnCredentials } from "@/server/ice";

export const dynamic = "force-dynamic";

/** Configuration the diagnostics page needs. TURN credentials are short-lived and only issued when a TURN service is configured. */
export async function GET(req: Request) {
  return guarded(req, { name: "diagnostics", csrf: false }, async (ip) => {
    if (!(await container().deps.limiter.allow(`rl:diag:${ip}`, 30, 60))) return fail("rate_limited");
    const c = config();
    const list = (s?: string) => (s ?? "").split(",").map((x) => x.trim()).filter(Boolean);
    const stun = list(c.DIAG_STUN_URLS), turn = list(c.DIAG_TURN_URLS);
    return json({
      signalUrl: c.livekitPublicWsUrl.replace(/^ws/, "http"),
      stunUrls: stun,
      turn: turn.length && c.DIAG_TURN_SECRET ? { urls: turn, ...turnCredentials(c.DIAG_TURN_SECRET, 300) } : null,
    });
  });
}
