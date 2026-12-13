import { container } from "@/server/container";
import { guarded } from "@/server/http";
import { log, errFields } from "@/server/logger";
import { inc } from "@/server/metrics";
import { drainOutbox } from "@/server/adapters/outbox-worker";
import { handleMediaEvent } from "@/server/use-cases";

export const dynamic = "force-dynamic";

/** Authenticated by LiveKit's signed Authorization header, not by cookies or Origin. */
export async function POST(req: Request) {
  return guarded(req, { name: "webhook", csrf: false }, async () => {
    if (Number(req.headers.get("content-length") ?? 0) > 64 * 1024) return new Response(null, { status: 413 });
    const raw = await req.text(); // the signature covers the exact bytes, so never parse before verifying
    const c = container();
    let event;
    try {
      event = await c.lk.parseWebhook(raw, req.headers.get("authorization") ?? undefined);
    } catch (e) {
      inc("webhook_failures_total", { reason: "signature" });
      log.warn("webhook rejected", errFields(e));
      return new Response(null, { status: 401 });
    }
    if (event) {
      try {
        await handleMediaEvent(c.deps, event);
        await drainOutbox(c.pool, c.deps.media);
      } catch (e) {
        inc("webhook_failures_total", { reason: "handler" });
        throw e; // 5xx makes the failure visible. Delivery is never assumed: the worker's reconcile repairs anything lost
      }
      inc("webhook_events_total", { type: event.type });
    }
    return new Response(null, { status: 200 });
  });
}
