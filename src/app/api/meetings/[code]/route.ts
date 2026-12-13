import { container } from "@/server/container";
import { fail, guarded, json, readBody, secretsFrom, validCode } from "@/server/http";
import { patchBody } from "@/server/schemas";
import { lookupMeeting, updateMeeting } from "@/server/use-cases";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ code: string }> };

/** What the pre-join screen may know about a meeting. */
export async function GET(req: Request, { params }: Ctx) {
  return guarded(req, { name: "lookup", csrf: false }, async (ip) => {
    const { code } = await params;
    if (!validCode(code)) return fail("not_found");
    const r = await lookupMeeting(container().deps, { code, ip, secrets: secretsFrom(req) });
    if (r.status === "error") return fail(r.error);
    return json({ passwordRequired: r.passwordRequired, e2ee: r.e2ee, isHost: r.isHost });
  });
}

/** Lock the meeting or switch the waiting room. Host, or a co-host when the host is away. */
export async function PATCH(req: Request, { params }: Ctx) {
  return guarded(req, { name: "update", csrf: true }, async (ip) => {
    const { code } = await params;
    if (!validCode(code)) return fail("not_found");
    const body = await readBody(req, patchBody);
    if (!body) return fail("invalid_input");
    const r = await updateMeeting(container().deps, { code, ip, secrets: secretsFrom(req), ...body });
    return r === "ok" ? json({ ok: true, ...body }) : fail(r);
  });
}
