import type { Metadata } from "next";
import { MeetingClient } from "@/features/meeting/meeting-client";

// Meeting links are private: keep them out of search indexes and previews.
export const metadata: Metadata = { title: "Meeting", robots: { index: false, follow: false } };

export default async function MeetingPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  // An invalid code goes through the same "not found" screen as an unknown one: nothing to tell them apart.
  return <MeetingClient code={code.toLowerCase()} />;
}
