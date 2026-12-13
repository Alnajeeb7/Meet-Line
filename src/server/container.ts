import pg from "pg";
import { Redis } from "ioredis";
import { config } from "./config";
import { log } from "./logger";
import { pgStore } from "./adapters/pg-store";
import { livekitMedia } from "./adapters/livekit-media";
import { redisLimiter } from "./adapters/redis-limiter";
import type { Deps } from "./ports";

export interface Container { pool: pg.Pool; redis: Redis; deps: Deps; lk: ReturnType<typeof livekitMedia> }

// Cached on globalThis so dev-server hot reloads do not leak connection pools.
const g = globalThis as typeof globalThis & { __meetline?: Container };

export function container(): Container {
  return (g.__meetline ??= build());
}

function build(): Container {
  const c = config();
  const pool = new pg.Pool({ connectionString: c.DATABASE_URL, max: c.DB_POOL_MAX, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000 });
  pool.on("error", (err) => log.error("pg pool error", { error: String(err) }));
  // Fail fast when Redis is down: joins are rejected (503), never allowed without rate limiting.
  const redis = new Redis(c.REDIS_URL, { maxRetriesPerRequest: 1, enableOfflineQueue: false, connectTimeout: 3000, lazyConnect: false });
  redis.on("error", (err) => log.warn("redis error", { error: String(err) }));
  const lk = livekitMedia(c.livekitHttpUrl, c.LIVEKIT_API_KEY, c.LIVEKIT_API_SECRET);
  return { pool, redis, lk, deps: { store: pgStore(pool), media: lk.media, limiter: redisLimiter(redis), now: () => new Date() } };
}
