import type { Metadata } from "next";
import { Card } from "@/components/ui";
import { JoinForm } from "@/features/join-form";

export const metadata: Metadata = { title: "Join a meeting" };

export default function JoinPage() {
  return (
    <div className="mx-auto flex max-w-md flex-col gap-4">
      <h1 className="text-3xl font-semibold tracking-tight">Join a meeting</h1>
      <Card><JoinForm autoFocus /></Card>
      <p className="text-sm text-muted">Paste the full invite link if the meeting is end-to-end encrypted: the key is part of the link.</p>
    </div>
  );
}
