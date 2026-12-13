import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { APP_NAME, TAGLINE } from "@/lib/brand";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: `${APP_NAME}: ${TAGLINE}`, template: `%s · ${APP_NAME}` },
  description: "Free video meetings in your browser. No account needed. Waiting room, password and optional end-to-end encryption.",
  robots: { index: true, follow: true },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", colorScheme: "dark light" };

// Runs before first paint so the saved theme never flashes. Carries the CSP nonce.
const THEME = `try{var s=localStorage.getItem("vc.prefs");var p=s?JSON.parse(s).theme:"system";var d=matchMedia("(prefers-color-scheme: dark)").matches;document.documentElement.dataset.theme=(p==="light"||(p!=="dark"&&!d))?"light":"dark"}catch(e){}`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Reading headers also makes every page dynamic, which is required for per-request CSP nonces.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <head><script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME }} /></head>
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
