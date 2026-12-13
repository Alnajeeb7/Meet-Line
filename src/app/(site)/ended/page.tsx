import type { Metadata } from "next";
import { ButtonLink, Card } from "@/components/ui";
import { CODE_RE } from "@/lib/invite";

export const metadata: Metadata = { title: "Meeting ended", robots: { index: false } };

const COPY: Record<string, { title: string; body: string; rejoin: boolean }> = {
  left: { title: "You left the meeting", body: "The meeting may still be going. You can rejoin while it's open.", rejoin: true },
  removed: { title: "You were removed from the meeting", body: "The host removed you, so you can't rejoin with this link.", rejoin: false },
  meeting_ended: { title: "The meeting has ended", body: "The host ended it, or it reached its time limit.", rejoin: false },
  duplicate: { title: "You joined from another tab or device", body: "Each person can be in a meeting from one place at a time. This session was closed.", rejoin: true },
};

export default async function Ended({ searchParams }: { searchParams: Promise<{ reason?: string; code?: string }> }) {
  const { reason = "", code = "" } = await searchParams;
  const c = COPY[reason] ?? COPY.meeting_ended!;
  const validCode = CODE_RE.test(code) ? code : null;
  return (
    <div className="mx-auto flex max-w-md flex-col gap-4">
      <Card className="flex flex-col gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">{c.title}</h1>
        <p className="text-muted">{c.body}</p>
        <div className="flex flex-wrap gap-2">
          {c.rejoin && validCode && <ButtonLink href={`/j/${validCode}`} variant="primary">Rejoin</ButtonLink>}
          <ButtonLink href="/new" variant={c.rejoin && validCode ? "secondary" : "primary"}>New meeting</ButtonLink>
          <ButtonLink href="/" variant="ghost">Home</ButtonLink>
        </div>
      </Card>
    </div>
  );
}
