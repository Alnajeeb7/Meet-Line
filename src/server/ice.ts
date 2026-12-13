import { createHmac } from "node:crypto";

/** coturn "use-auth-secret" REST credentials: username is an expiry timestamp, credential is HMAC-SHA1 of it. */
export function turnCredentials(secret: string, ttlSec: number, now = Date.now(), label = "diag") {
  const username = `${Math.floor(now / 1000) + ttlSec}:${label}`;
  return { username, credential: createHmac("sha1", secret).update(username).digest("base64") };
}
