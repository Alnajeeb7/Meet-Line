import type { Redis } from "ioredis";
import type { Limiter } from "../ports";

// Atomic fixed window: the counter can never be left without an expiry.
const SCRIPT = `local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return n`;

// Never creates a key, so a refund cannot leave a counter without an expiry.
const REFUND = `if redis.call('EXISTS', KEYS[1]) == 1 then redis.call('DECR', KEYS[1]) end`;

export const redisLimiter = (redis: Redis): Limiter => ({
  allow: async (key, limit, windowSec) => Number(await redis.eval(SCRIPT, 1, key, windowSec)) <= limit,
  refund: async (key) => { await redis.eval(REFUND, 1, key); },
});
