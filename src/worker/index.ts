// Background worker: outbox retries, reconciliation and housekeeping. Run any number of copies:
// outbox claims are lock-safe, and reconcile/housekeeping run only on the copy holding the advisory lock.
import pg from "pg";
import { config } from "../server/config";
import { container } from "../server/container";
import { errFields, log } from "../server/logger";
import { drainOutbox } from "../server/adapters/outbox-worker";
import { reconcile } from "../server/adapters/reconcile";
import { housekeeping } from "../server/adapters/housekeeping";

const OUTBOX_EVERY_MS = 3_000;
const HOUSEKEEPING_EVERY_MS = 15_000; // time limits end meetings within seconds of the deadline
const RECONCILE_EVERY_MS = 60_000;
const LEADER_LOCK = 727002;

const cfg = config();
const c = container();
let stopping = false;
const inflight = new Set<Promise<unknown>>();

// A dedicated connection holds the session-level advisory lock. If this process dies, Postgres releases it.
const leaderConn = new pg.Client({ connectionString: cfg.DATABASE_URL });
leaderConn.on("error", (e) => log.error("leader connection lost", errFields(e)));
await leaderConn.connect();
let wasLeader = false;
async function isLeader(): Promise<boolean> {
  try {
    const { rows } = await leaderConn.query<{ ok: boolean }>("SELECT pg_try_advisory_lock($1) AS ok", [LEADER_LOCK]);
    const ok = rows[0]?.ok === true;
    if (ok !== wasLeader) log.info(ok ? "became leader" : "lost leadership");
    wasLeader = ok;
    return ok;
  } catch { wasLeader = false; return false; }
}

function every(name: string, ms: number, job: () => Promise<void>, leaderOnly = false) {
  let running = false;
  const tick = async () => {
    if (stopping || running) return;
    running = true;
    const p = (async () => {
      try {
        if (leaderOnly && !(await isLeader())) return;
        await job();
      } catch (e) { log.error(`${name} failed`, errFields(e)); }
      finally { running = false; }
    })();
    inflight.add(p); await p; inflight.delete(p);
  };
  const t = setInterval(() => void tick(), ms);
  void tick();
  return t;
}

const timers = [
  every("outbox", OUTBOX_EVERY_MS, () => drainOutbox(c.pool, c.deps.media)),
  every("housekeeping", HOUSEKEEPING_EVERY_MS, async () => {
    const r = await housekeeping(c.pool, cfg.RETENTION_DAYS);
    if (r.expiredUnused || r.endedOverLimit || r.purgedMeetings) log.info("housekeeping", { ...r });
  }, true),
  every("reconcile", RECONCILE_EVERY_MS, () => reconcile(c.deps, c.pool, c.lk.rooms), true),
];
log.info("worker started", { retentionDays: cfg.RETENTION_DAYS });

async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  log.info("worker stopping", { signal });
  timers.forEach(clearInterval);
  await Promise.allSettled([...inflight]);
  await leaderConn.end().catch(() => undefined);
  await c.pool.end().catch(() => undefined);
  c.redis.disconnect();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
