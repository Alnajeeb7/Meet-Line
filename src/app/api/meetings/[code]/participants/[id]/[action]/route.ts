import { container } from "@/server/container";
import { fail, guarded, json, secretsFrom, UUID, validCode } from "@/server/http";
import { log, errFields } from "@/server/logger";
import { inc } from "@/server/metrics";
import { drainOutbox } from "@/server/adapters/outbox-worker";
import { ACTIONS } from "@/server/schemas";
import { moderateAs } from "@/server/use-cases";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ code: string; id: string; action: string }> }) {
  return guarded(req, { name: "moderate", csrf: true }, async (ip) => {
    const { code, id, action } = await params;
    if (!validCode(code)) return fail("not_found");
    if (!UUID.test(id) || !(ACTIONS as readonly string[]).includes(action)) return fail("invalid_input");

    const c = container();
    const r = await moderateAs(c.deps, { code, ip, secrets: secretsFrom(req), action: action as (typeof ACTIONS)[number], targetId: id });
    inc("moderation_total", { action, result: r });
    if (r !== "ok") return fail(r);
    // Removal, mute and role changes reach the media server through the outbox. Drain now; the worker retries on failure.
    await drainOutbox(c.pool, c.deps.media).catch((e) => log.warn("outbox drain after moderation failed; worker will retry", errFields(e)));
    return json({ ok: true });
  });
}
