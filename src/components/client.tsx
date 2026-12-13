"use client";
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Check, Copy, X } from "lucide-react";
import { Button, cx } from "./ui";

/** Native <dialog>: focus is trapped, Escape closes, and the page behind becomes inert. */
export function Dialog({ open, onClose, title, children, className }: { open: boolean; onClose: () => void; title: string; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current; if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} aria-labelledby={titleId} onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose(); }} className={className}>
      {open && (
        <div className="flex flex-col gap-4 p-5">
          <div className="flex items-start justify-between gap-4">
            <h2 id={titleId} className="text-lg font-semibold">{title}</h2>
            <button type="button" aria-label="Close" onClick={onClose} className="-m-2 inline-flex min-h-11 min-w-11 items-center justify-center rounded-md text-muted hover:text-fg"><X size={20} aria-hidden /></button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

export function ConfirmDialog({ open, title, body, confirmLabel, danger, busy, onConfirm, onCancel }: {
  open: boolean; title: string; body: ReactNode; confirmLabel: string; danger?: boolean; busy?: boolean; onConfirm: () => void; onCancel: () => void;
}) {
  return (
    <Dialog open={open} onClose={onCancel} title={title}>
      <div className="text-sm text-muted">{body}</div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" onClick={onCancel}>Cancel</Button>
        <Button variant={danger ? "danger" : "primary"} onClick={onConfirm} disabled={busy}>{confirmLabel}</Button>
      </div>
    </Dialog>
  );
}

async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* insecure context or denied: fall back */ }
  try {
    const ta = document.createElement("textarea");
    ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand("copy"); ta.remove(); return ok;
  } catch { return false; }
}
export function CopyButton({ text, label, variant = "secondary", className }: { text: string; label: string; variant?: "primary" | "secondary" | "ghost"; className?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => { if (state === "idle") return; const t = setTimeout(() => setState("idle"), 2500); return () => clearTimeout(t); }, [state]);
  return (
    <>
      <Button variant={variant} className={className} onClick={async () => setState((await copyText(text)) ? "copied" : "failed")}>
        {state === "copied" ? <Check size={18} aria-hidden /> : <Copy size={18} aria-hidden />}
        {state === "copied" ? "Copied" : state === "failed" ? "Select and copy manually" : label}
      </Button>
      <span className="sr-only" role="status">{state === "copied" ? "Copied to clipboard" : ""}</span>
    </>
  );
}

// ---------------------------------------------------------------- toasts
interface Toast { id: number; text: string; tone: "info" | "danger" }
const ToastCtx = createContext<(text: string, tone?: Toast["tone"]) => void>(() => undefined);
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const seq = useRef(0);
  const push = useCallback((text: string, tone: Toast["tone"] = "info") => {
    const id = ++seq.current;
    setItems((x) => (x.some((t) => t.text === text) ? x : [...x.slice(-3), { id, text, tone }])); // never stack duplicates
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), 6000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 top-3 z-50 flex flex-col items-center gap-2 px-3">
        {items.map((t) => (
          <div key={t.id} className={cx("pointer-events-auto max-w-md rounded-md border bg-surface px-4 py-2 text-sm shadow-none", t.tone === "danger" ? "border-danger" : "border-border")}>{t.text}</div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

// ---------------------------------------------------------------- menu
export interface MenuItem { label: string; icon?: ReactNode; onSelect: () => void; danger?: boolean; hidden?: boolean }
export function MenuButton({ trigger, items, align = "end", up = false }: { trigger: (p: { onClick: () => void; "aria-haspopup": "menu"; "aria-expanded": boolean }) => ReactNode; items: MenuItem[]; align?: "start" | "end"; up?: boolean }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const visible = items.filter((i) => !i.hidden);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setOpen(false); (root.current?.querySelector("button") as HTMLElement | null)?.focus(); }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const els = [...(root.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
        const i = els.indexOf(document.activeElement as HTMLElement);
        els[(i + (e.key === "ArrowDown" ? 1 : -1) + els.length) % els.length]?.focus(); e.preventDefault();
      }
    };
    document.addEventListener("pointerdown", away); document.addEventListener("keydown", key);
    queueMicrotask(() => root.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus());
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", key); };
  }, [open]);
  return (
    <div ref={root} className="relative">
      {trigger({ onClick: () => setOpen((o) => !o), "aria-haspopup": "menu", "aria-expanded": open })}
      {open && (
        <div role="menu" className={cx("absolute z-40 min-w-56 rounded-md border border-border bg-surface p-1", up ? "bottom-full mb-2" : "top-full mt-2", align === "end" ? "end-0" : "start-0")}>
          {visible.map((i) => (
            <button key={i.label} role="menuitem" type="button" onClick={() => { setOpen(false); i.onSelect(); }}
              className={cx("flex min-h-11 w-full items-center gap-3 rounded-sm px-3 text-start text-sm hover:bg-raised", i.danger && "text-danger")}>
              {i.icon}{i.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
