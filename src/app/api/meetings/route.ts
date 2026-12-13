import { config } from "@/server/config";
import { container } from "@/server/container";
import { fail, guarded, json, readBody, setCookie } from "@/server/http";
import { inc } from "@/server/metrics";
import { createBody } from "@/server/schemas";
import { createMeeting } from "@/server/use-cases";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  return guarded(req, { name: "create", csrf: true }, async (ip) => {
    const body = await readBody(req, createBody);
    if (!body) return fail("invalid_input");
    const r = await createMeeting(container().deps, { ip, ...body });
    inc("meetings_created_total", { result: r.status === "error" ? r.error : "ok" });
    if (r.status === "error") return fail(r.error);
    // The host secret travels only in an HttpOnly cookie. It is never in the body, a URL or a log.
    return json(
      { code: r.code, url: `${config().APP_ORIGIN}/j/${r.code}`, e2ee: body.e2ee, limits: r.limits },
      { status: 201, cookies: [setCookie(`host_${r.meetingId}`, r.hostSecret)] },
    );
  });
}
