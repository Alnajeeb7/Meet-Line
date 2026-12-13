"use client";
import { Button } from "@/components/ui";
export default function Error({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-4">
      <h1 className="text-3xl font-semibold tracking-tight">Something went wrong</h1>
      <p className="text-muted">The page couldn&apos;t load. This is on our side. Try again in a moment.</p>
      <div><Button variant="primary" onClick={reset}>Try again</Button></div>
    </div>
  );
}
