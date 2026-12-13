import { Lock, MonitorSmartphone, Users } from "lucide-react";
import { ButtonLink, Card } from "@/components/ui";
import { JoinForm } from "@/features/join-form";
import { APP_NAME, TAGLINE } from "@/lib/brand";

export default function Landing() {
  return (
    <div className="flex flex-col gap-14">
      <section className="hero-gradient -mx-4 flex flex-col items-center gap-6 px-4 pb-4 pt-6 text-center sm:pt-12">
        <h1 className="max-w-2xl text-4xl font-semibold tracking-tight sm:text-5xl">{TAGLINE}</h1>
        <p className="max-w-xl text-lg text-muted">No account and nothing to install. Start a meeting, share the link, and talk. One-to-one calls can run up to 24 hours. Groups of up to 8 can meet for an hour, free.</p>
        <div className="flex w-full max-w-md flex-col items-stretch gap-4">
          <ButtonLink href="/new" variant="primary" className="min-h-12 text-base">New meeting</ButtonLink>
          <div className="flex items-center gap-3 text-sm text-muted" aria-hidden><span className="h-px flex-1 bg-border" />or<span className="h-px flex-1 bg-border" /></div>
          <JoinForm />
        </div>
      </section>

      <section aria-label="What you get" className="grid gap-4 md:grid-cols-3">
        <Card className="flex flex-col gap-2"><Lock aria-hidden className="text-accent" /><h2 className="text-lg font-semibold">You decide who gets in</h2><p className="text-muted">A waiting room is on by default. Add a password, lock the meeting once everyone is here, and remove anyone at any time.</p></Card>
        <Card className="flex flex-col gap-2"><Users aria-hidden className="text-accent" /><h2 className="text-lg font-semibold">Optional end-to-end encryption</h2><p className="text-muted">Turn it on when you create a meeting. The key stays in the link, so our servers can&apos;t decrypt your audio and video. <a className="underline" href="/security">What that does and doesn&apos;t cover.</a></p></Card>
        <Card className="flex flex-col gap-2"><MonitorSmartphone aria-hidden className="text-accent" /><h2 className="text-lg font-semibold">Works where you are</h2><p className="text-muted">Chrome, Edge, Firefox and Safari on laptops and phones. If a network blocks calls, {APP_NAME} tells you plainly instead of failing silently.</p></Card>
      </section>
    </div>
  );
}
