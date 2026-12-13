import { ButtonLink } from "@/components/ui";
export default function NotFound() {
  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-4">
      <h1 className="text-3xl font-semibold tracking-tight">Page not found</h1>
      <p className="text-muted">That page doesn&apos;t exist. If you were looking for a meeting, check the code or link you were sent.</p>
      <div className="flex gap-2"><ButtonLink href="/" variant="primary">Home</ButtonLink><ButtonLink href="/new">New meeting</ButtonLink></div>
    </div>
  );
}
