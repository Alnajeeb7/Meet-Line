import { config } from "@/server/config";
import { container } from "@/server/container";
import { entitlements } from "@/server/entitlements";
import { fail, guarded, json, readBody, secretsFrom, setCookie, validCode } from "@/server/http";
import { inc } from "@/server/metrics";
import { joinBody } from "@/server/schemas";
import { joinMeeting } from "@/server/use-cases";

export const dynamic = "force-dynamic";

/** First join, waiting-room polling and rejoin are one idempotent call. */
export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  return guarded(req, { name: "join", csrf: true }, async (ip) => {
    const { code } = await params;
    if (!validCode(code)) return fail("not_found");
    const body = await readBody(req, joinBody);
    if (!body) return fail("invalid_input");

    const r = await joinMeeting(container().deps, {
      code, ip, displayName: body.displayName, password: body.password, secrets: secretsFrom(req),
    });
    inc("join_requests_total", { result: r.status === "error" ? r.error : r.status });
    if (r.status === "error") return fail(r.error);

    const cookies = [setCookie(`rejoin_${r.room}`, r.rejoinSecret)];
    if (r.status === "waiting") return json({ status: "waiting" }, { cookies });
    return json({
      status: "admitted",
      token: r.token,
      serverUrl: config().livekitPublicWsUrl,
      identity: r.identity,
      role: r.role,
      displayName: r.displayName,
      e2ee: r.e2ee,
      endsAt: r.endsAt.toISOString(),
      limits: { maxVideoHeight: entitlements("free").maxVideoHeight },
    }, { cookies });
  });
}
