import { container } from "@/server/container";
import { fail, guarded, json, secretsFrom, validCode } from "@/server/http";
import { listRoster } from "@/server/use-cases";

export const dynamic = "force-dynamic";

/** Moderators only: the waiting room and the roster, polled every few seconds. */
export async function GET(req: Request, { params }: { params: Promise<{ code: string }> }) {
  return guarded(req, { name: "roster", csrf: false }, async (ip) => {
    const { code } = await params;
    if (!validCode(code)) return fail("not_found");
    const r = await listRoster(container().deps, { code, ip, secrets: secretsFrom(req) });
    if (r.status === "error") return fail(r.error);
    return json({ me: r.me, meeting: { ...r.meeting, endsAt: r.meeting.endsAt.toISOString() }, participants: r.participants });
  });
}
