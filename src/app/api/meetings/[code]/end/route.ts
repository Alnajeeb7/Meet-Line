import { container } from "@/server/container";
import { fail, guarded, json, secretsFrom, validCode } from "@/server/http";
import { log, errFields } from "@/server/logger";
import { drainOutbox } from "@/server/adapters/outbox-worker";
import { moderateAs } from "@/server/use-cases";

export const dynamic = "force-dynamic";

/** End for everyone. The database closes access first; the media room is deleted through the outbox. */
export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  return guarded(req, { name: "end", csrf: true }, async (ip) => {
    const { code } = await params;
    if (!validCode(code)) return fail("not_found");
    const c = container();
    const r = await moderateAs(c.deps, { code, ip, secrets: secretsFrom(req), action: "end" });
    if (r !== "ok") return fail(r);
    await drainOutbox(c.pool, c.deps.media).catch((e) => log.warn("outbox drain after end failed; worker will retry", errFields(e)));
    return json({ ok: true });
  });
}
