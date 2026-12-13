import { NextResponse, type NextRequest } from "next/server";

/**
 * Per-request Content-Security-Policy with a nonce (Next.js proxy convention).
 * Scripts: only our own bundles and nonce-tagged inline scripts. Media: only this origin, blobs and the LiveKit server.
 */
export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const dev = process.env.NODE_ENV === "development";
  const appOrigin = process.env.APP_ORIGIN ?? "";
  const lk = (process.env.LIVEKIT_PUBLIC_URL ?? process.env.LIVEKIT_URL ?? "").replace(/\/+$/, "");
  const lkHttp = lk.replace(/^ws/, "http");
  const lkWs = lk.replace(/^http/, "ws");

  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    // Inline style attributes are used by layout code; script injection is what the nonce above guards against.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    `connect-src 'self' ${lkHttp} ${lkWs}${dev ? " ws://localhost:* ws://127.0.0.1:*" : ""}`,
    "media-src 'self' blob: mediastream:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    appOrigin.startsWith("https:") ? "upgrade-insecure-requests" : "",
  ].filter(Boolean).join("; ");

  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("content-security-policy", csp);
  if (appOrigin.startsWith("https:")) response.headers.set("strict-transport-security", "max-age=63072000; includeSubDomains");
  return response;
}

export const config = {
  // API routes return JSON and need no CSP; static assets and prefetches are skipped.
  matcher: [{ source: "/((?!api|_next/static|_next/image|favicon.ico).*)", missing: [{ type: "header", key: "next-router-prefetch" }, { type: "header", key: "purpose", value: "prefetch" }] }],
};
