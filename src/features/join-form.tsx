"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Field, Input } from "@/components/ui";
import { invitePath, parseInvite } from "@/lib/invite";

/** Accepts a full invite link (including its #k= key), a code, or a code typed without dashes. */
export function JoinForm({ autoFocus }: { autoFocus?: boolean }) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  function go(e: React.FormEvent) {
    e.preventDefault();
    const inv = parseInvite(value);
    if (!inv) { setError("That doesn't look like a meeting code or link. A code looks like abc-defg-hjk."); return; }
    router.push(invitePath(inv.code, inv.key));
  }
  return (
    <form onSubmit={go} className="flex w-full flex-col gap-2" noValidate>
      <Field label="Join with a code or link" id="join" error={error}>
        <div className="flex gap-2">
          <Input id="join" value={value} onChange={(e) => { setValue(e.target.value); setError(null); }} placeholder="abc-defg-hjk" autoComplete="off" autoCapitalize="off" spellCheck={false} autoFocus={autoFocus} aria-describedby={error ? "join-error" : undefined} className="font-mono" />
          <Button type="submit" variant="secondary">Join</Button>
        </div>
      </Field>
    </form>
  );
}
