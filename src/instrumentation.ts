// Runs once when the server starts. A misconfigured deployment fails here, loudly, not on the first user request.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { config } = await import("./server/config");
  const c = config();
  const { log } = await import("./server/logger");
  log.info("server starting", { origin: c.APP_ORIGIN, trustedIpHeader: c.TRUSTED_IP_HEADER ?? null });
  if (!c.TRUSTED_IP_HEADER) log.warn("TRUSTED_IP_HEADER is not set: all clients share one rate-limit bucket (local testing only)");
}
