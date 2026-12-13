import type { Metadata } from "next";
import { Check, Minus } from "lucide-react";
import { Alert } from "@/components/ui";
import { entitlements } from "@/server/entitlements";

export const metadata: Metadata = { title: "Pricing" };

// Every number comes from the one entitlements function, so this page cannot drift from what the server enforces.
export default function Pricing() {
  const f = entitlements("free"), p = entitlements("premium");
  const hours = (m: number) => (m >= 1440 ? "24 hours" : `${m} minutes`);
  const yes = <span className="inline-flex items-center gap-1"><Check size={16} aria-hidden /><span>Included</span></span>;
  const no = <span className="inline-flex items-center gap-1 text-muted"><Minus size={16} aria-hidden /><span>Not included</span></span>;
  const rows: Array<[string, React.ReactNode, React.ReactNode]> = [
    ["One-to-one calls", `Up to ${hours(f.oneToOneMinutes)}`, `Up to ${hours(p.oneToOneMinutes)}`],
    ["Group size and length", `${f.maxGroupSize} people, ${hours(f.groupMinutes)}`, `${p.maxGroupSize} people, ${hours(p.groupMinutes)}`],
    ["Video quality", `Up to ${f.maxVideoHeight}p`, "Up to 4K where your device supports it"],
    ["Cloud recording", f.canRecord ? yes : no, p.canRecord ? yes : no],
    ["Waiting room, password and host controls", yes, yes],
    ["End-to-end encryption option", yes, yes],
    ["Screen sharing and chat", yes, yes],
  ];
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Pricing</h1>
        <p className="mt-2 max-w-2xl text-muted">Security and moderation are never behind a paywall. Limits are about length, size and quality.</p>
      </div>
      <Alert tone="info">Premium isn&apos;t available yet, and there is no sign-up or payment here. Everything in the Free column works today, with no account.</Alert>
      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full min-w-[34rem] border-collapse text-start">
          <caption className="sr-only">Free and Premium plans compared</caption>
          <thead><tr className="border-b border-border bg-surface">
            <th scope="col" className="p-3 text-start text-sm font-medium text-muted">Feature</th>
            <th scope="col" className="p-3 text-start text-sm font-medium">Free</th>
            <th scope="col" className="p-3 text-start text-sm font-medium">Premium <span className="font-normal text-muted">(not yet available)</span></th>
          </tr></thead>
          <tbody>{rows.map(([label, a, b]) => (
            <tr key={label} className="border-b border-border last:border-0">
              <th scope="row" className="p-3 text-start text-sm font-normal text-muted">{label}</th><td className="p-3">{a}</td><td className="p-3">{b}</td>
            </tr>))}</tbody>
        </table>
      </div>
      <p className="text-sm text-muted">The time limit starts when the first person is let in, and everyone sees a warning five minutes before it ends.</p>
    </div>
  );
}
