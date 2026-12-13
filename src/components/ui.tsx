import Link from "next/link";
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";

export const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(" ");

type Variant = "primary" | "secondary" | "ghost" | "danger" | "danger-outline";
const base = "inline-flex min-h-11 min-w-11 select-none items-center justify-center gap-2 rounded-md px-4 text-sm font-medium transition-colors duration-[160ms] ease-out disabled:pointer-events-none disabled:opacity-50";
const variants: Record<Variant, string> = {
  primary: "bg-accent text-on-accent hover:brightness-110",
  secondary: "border border-border bg-raised text-fg hover:bg-surface",
  ghost: "text-fg hover:bg-raised",
  danger: "bg-danger text-on-danger hover:brightness-110",
  "danger-outline": "border border-danger text-danger hover:bg-raised",
};
export const buttonClass = (variant: Variant = "secondary", extra?: string) => cx(base, variants[variant], extra);

export function Button({ variant = "secondary", className, type = "button", ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return <button type={type} className={buttonClass(variant, className)} {...p} />;
}
export function ButtonLink({ variant = "secondary", className, href, ...p }: AnchorHTMLAttributes<HTMLAnchorElement> & { variant?: Variant; href: string }) {
  return <Link href={href} className={buttonClass(variant, className)} {...p} />;
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx("rounded-md border border-border bg-surface p-4 sm:p-6", className)}>{children}</div>;
}

const badgeTone = { host: "border-accent text-accent", cohost: "border-accent text-fg", guest: "border-border text-muted", neutral: "border-border text-muted" };
/** onVideo: the label sits on an always-dark video overlay, so it uses fixed light colours in both themes. */
export function Badge({ tone = "neutral", onVideo, children }: { tone?: keyof typeof badgeTone; onVideo?: boolean; children: ReactNode }) {
  return <span className={cx("inline-flex items-center rounded-sm border px-1.5 text-xs font-medium leading-5", onVideo ? (tone === "guest" || tone === "neutral" ? "border-white/40 text-white/85" : "border-white/80 text-white") : badgeTone[tone])}>{children}</span>;
}

export function Field({ label, hint, error, id, children }: { label: string; hint?: string; error?: string | null; id: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      {children}
      {hint && !error && <p id={`${id}-hint`} className="text-sm text-muted">{hint}</p>}
      {error && <p id={`${id}-error`} role="alert" className="text-sm text-danger">{error}</p>}
    </div>
  );
}
const control = "min-h-11 w-full rounded-md border border-border bg-bg px-3 text-fg placeholder:text-muted";
export function Input({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) { return <input className={cx(control, className)} {...p} />; }
export function Select({ className, ...p }: SelectHTMLAttributes<HTMLSelectElement>) { return <select className={cx(control, "pe-8", className)} {...p} />; }

/** A real checkbox with role=switch. State is spelled out in text, not shown by colour alone. */
export function Switch({ checked, onChange, label, description, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string; disabled?: boolean }) {
  return (
    <label className={cx("flex min-h-11 cursor-pointer items-start gap-3 py-1", disabled && "cursor-not-allowed opacity-50")}>
      <input type="checkbox" role="switch" className="peer sr-only" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span aria-hidden className="relative mt-0.5 inline-block h-6 w-11 shrink-0 rounded-full border border-border bg-raised transition-colors duration-[160ms] peer-checked:border-accent peer-checked:bg-accent peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent after:absolute after:start-0.5 after:top-0.5 after:h-4.5 after:w-4.5 after:rounded-full after:bg-muted after:transition-transform after:duration-[160ms] peer-checked:after:translate-x-5 peer-checked:after:bg-on-accent rtl:peer-checked:after:-translate-x-5" />
      <span className="flex flex-col">
        <span className="font-medium">{label} <span className="text-sm font-normal text-muted">({checked ? "On" : "Off"})</span></span>
        {description && <span className="text-sm text-muted">{description}</span>}
      </span>
    </label>
  );
}

export function Spinner({ label = "Loading" }: { label?: string }) {
  return <span role="status" aria-label={label} className="inline-block h-5 w-5 animate-spin rounded-full border-2 border-border border-t-accent motion-reduce:animate-none" />;
}
export function Alert({ tone = "info", children, className }: { tone?: "info" | "danger" | "warn"; children: ReactNode; className?: string }) {
  return <div role={tone === "danger" ? "alert" : "status"} className={cx("rounded-md border p-3 text-sm", tone === "danger" ? "border-danger text-fg" : tone === "warn" ? "border-accent text-fg" : "border-border text-muted", className)}>{children}</div>;
}
