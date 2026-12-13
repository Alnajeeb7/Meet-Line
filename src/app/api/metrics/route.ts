import { timingSafeEqual } from "node:crypto";
import { config } from "@/server/config";
import { container } from "@/server/container";
import { render } from "@/server/metrics";

export const dynamic = "force-dynamic";

/** Prometheus scrape endpoint. Off (404) unless METRICS_TOKEN is set, then bearer-token protected. */
export async function GET(req: Request) {
  const token = config().METRICS_TOKEN;
  if (!token) return new Response(null, { status: 404 });
  const given = Buffer.from((req.headers.get("authorization") ?? "").replace(/^Bearer /, ""));
  const want = Buffer.from(token);
  if (given.length !== want.length || !timingSafeEqual(given, want)) return new Response(null, { status: 401 });

  // Outbox health comes from Postgres, so every replica reports the same truth.
  const { rows } = await container().pool.query<{ pending: string; oldest: string; max_attempts: string; active: string; waiting: string }>(
    `SELECT (SELECT count(*) FROM outbox WHERE done_at IS NULL) AS pending,
            (SELECT COALESCE(EXTRACT(EPOCH FROM now() - min(run_after)), 0) FROM outbox WHERE done_at IS NULL) AS oldest,
            (SELECT COALESCE(max(attempts), 0) FROM outbox WHERE done_at IS NULL) AS max_attempts,
            (SELECT count(*) FROM meetings WHERE status = 'active') AS active,
            (SELECT count(*) FROM participants WHERE state = 'waiting') AS waiting`);
  const r = rows[0]!;
  return new Response(render({
    outbox_pending: Number(r.pending), outbox_oldest_pending_seconds: Math.round(Number(r.oldest)),
    outbox_max_attempts: Number(r.max_attempts), meetings_active: Number(r.active), participants_waiting: Number(r.waiting),
  }), { headers: { "content-type": "text/plain; version=0.0.4", "cache-control": "no-store" } });
}
