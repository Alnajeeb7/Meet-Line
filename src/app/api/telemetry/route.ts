import { container } from "@/server/container";
import { fail, guarded, json, readBody } from "@/server/http";
import { BUCKETS, inc, observe } from "@/server/metrics";
import { telemetryBody } from "@/server/schemas";

export const dynamic = "force-dynamic";

/** Anonymous call-quality samples from browsers. No names, codes, tokens or IP addresses are accepted or stored. */
export async function POST(req: Request) {
  return guarded(req, { name: "telemetry", csrf: true }, async (ip) => {
    if (!(await container().deps.limiter.allow(`rl:telemetry:${ip}`, 60, 60))) return fail("rate_limited");
    const body = await readBody(req, telemetryBody);
    if (!body) return fail("invalid_input");
    for (const e of body.events) {
      if (e.type === "join") observe("join_to_first_audio_ms", e.ms, BUCKETS.ms);
      else if (e.type === "quality") {
        observe("call_rtt_ms", e.rttMs, BUCKETS.rtt); observe("call_packet_loss_pct", e.lossPct, BUCKETS.pct);
        observe("call_jitter_ms", e.jitterMs, BUCKETS.jitter); inc("ice_candidate_type_total", { type: e.candidate });
      } else if (e.type === "reconnect") inc("reconnects_total", { kind: e.kind });
      else inc("client_failures_total", { reason: e.reason });
    }
    return json({ ok: true });
  });
}
