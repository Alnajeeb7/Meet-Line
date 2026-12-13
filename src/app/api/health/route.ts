import { container } from "@/server/container";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";
const within = <T,>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);

/** Readiness: Postgres and Redis must be up. LiveKit being down is reported as "degraded" (calls fail, the site still works). */
export async function GET() {
  const c = container();
  const ok = (p: Promise<unknown>) => within(p, 2000).then(() => true, () => false);
  const [postgres, redis, livekit] = await Promise.all([
    ok(c.pool.query("SELECT 1")), ok(c.redis.ping()), ok(c.lk.rooms.listRooms()),
  ]);
  const status = !postgres || !redis ? "down" : !livekit ? "degraded" : "ok";
  return json({ status, checks: { postgres, redis, livekit } }, { status: status === "down" ? 503 : 200 });
}
