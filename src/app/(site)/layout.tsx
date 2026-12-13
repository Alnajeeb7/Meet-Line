import Link from "next/link";
import { APP_NAME } from "@/lib/brand";

export default function SiteLayout({ children }: { children: React.ReactNode }) {
  const contact = process.env.CONTACT_EMAIL;
  const link = "rounded-sm px-2 py-2 text-muted hover:text-fg";
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b border-border">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4 px-4 py-2">
          <Link href="/" className="flex min-h-11 items-center gap-2 text-lg font-semibold tracking-tight">
            <span aria-hidden className="inline-block h-3 w-3 rounded-full bg-accent" />{APP_NAME}
          </Link>
          <nav aria-label="Main" className="flex flex-wrap items-center gap-1 text-sm">
            <Link className={link} href="/pricing">Pricing</Link>
            <Link className={link} href="/help">Help</Link>
            <Link className={link} href="/settings">Settings</Link>
          </nav>
        </div>
      </header>
      <main id="main" className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:py-12">{children}</main>
      <footer className="border-t border-border">
        <nav aria-label="Legal" className="mx-auto flex w-full max-w-5xl flex-wrap items-center gap-x-1 px-4 py-3 text-sm">
          <Link className={link} href="/security">Security</Link>
          <Link className={link} href="/terms">Terms</Link>
          <Link className={link} href="/privacy">Privacy</Link>
          {contact ? <a className={link} href={`mailto:${contact}?subject=Report%20abuse`}>Report abuse</a> : <Link className={link} href="/help#report">Report abuse</Link>}
        </nav>
      </footer>
    </div>
  );
}
