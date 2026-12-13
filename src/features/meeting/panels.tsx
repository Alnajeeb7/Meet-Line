"use client";
import { useEffect, useRef, useState } from "react";
import { Check, Crown, EllipsisVertical, MicOff, MonitorUp, Send, UserMinus, VolumeX, X } from "lucide-react";
import { Badge, Button, cx } from "@/components/ui";
import { MenuButton } from "@/components/client";
import type { Roster } from "@/lib/api";
import type { ChatMessage, ParticipantView } from "@/features/rtc/types";
import { Avatar, roleLabel } from "./tiles";

export function PanelShell({ title, onClose, children, id }: { title: string; onClose: () => void; children: React.ReactNode; id: string }) {
  return (
    <aside id={id} aria-label={title} className="fixed inset-x-0 bottom-0 top-14 z-30 flex flex-col border-t border-border bg-surface sm:static sm:inset-auto sm:z-auto sm:w-80 sm:shrink-0 sm:rounded-md sm:border">
      <div className="flex items-center justify-between border-b border-border ps-4 pe-1">
        <h2 className="text-base font-semibold">{title}</h2>
        <button type="button" onClick={onClose} aria-label={`Close ${title.toLowerCase()}`} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md text-muted hover:text-fg"><X size={20} aria-hidden /></button>
      </div>
      {children}
    </aside>
  );
}

export interface PeopleProps {
  everyone: ParticipantView[]; roster: Roster | null; isMod: boolean; hostPower: boolean;
  onAdmit: (id: string, name: string) => void; onDeny: (id: string) => void;
  onMute: (id: string, name: string) => void; onPromote: (id: string, name: string) => void; onRemove: (id: string, name: string) => void;
  onClose: () => void;
}

export function PeoplePanel(p: PeopleProps) {
  const waiting = p.roster?.participants.filter((x) => x.state === "waiting") ?? [];
  return (
    <PanelShell id="panel-people" title="People" onClose={p.onClose}>
      <div className="flex-1 overflow-y-auto p-3">
        {p.isMod && (
          <section aria-label="Waiting room" className="mb-4">
            <h3 className="mb-2 text-sm font-medium">Waiting to join ({waiting.length})</h3>
            {waiting.length === 0 ? <p className="text-sm text-muted">No one is waiting.</p> : (
              <ul className="flex flex-col gap-2">
                {waiting.map((w) => (
                  <li key={w.id} className="flex items-center gap-2 rounded-md border border-border p-2">
                    <Avatar name={w.displayName} size="sm" />
                    <span dir="auto" className="min-w-0 flex-1 truncate [unicode-bidi:plaintext]">{w.displayName}</span>
                    <Button variant="primary" className="min-h-11 px-3" aria-label={`Admit ${w.displayName}`} onClick={() => p.onAdmit(w.id, w.displayName)}><Check size={16} aria-hidden />Admit</Button>
                    <Button variant="secondary" className="min-h-11 px-3" aria-label={`Deny ${w.displayName}`} onClick={() => p.onDeny(w.id)}><X size={16} aria-hidden />Deny</Button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        <section aria-label="In the meeting">
          <h3 className="mb-2 text-sm font-medium">In the meeting ({p.everyone.length})</h3>
          <ul className="flex flex-col gap-1">
            {p.everyone.map((x) => {
              const canAct = p.isMod && !x.isLocal && x.role !== "host";
              return (
                <li key={x.identity} className="flex items-center gap-2 rounded-md p-2 hover:bg-raised">
                  <Avatar name={x.name} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2"><span dir="auto" className="truncate [unicode-bidi:plaintext]">{x.name}{x.isLocal && " (You)"}</span><Badge tone={x.role}>{roleLabel[x.role]}</Badge></div>
                    <div className="flex items-center gap-2 text-xs text-muted">
                      {x.micOn ? <span>Mic on</span> : <span className="flex items-center gap-1"><MicOff size={12} aria-hidden />Muted</span>}
                      {x.screenOn && <span className="flex items-center gap-1"><MonitorUp size={12} aria-hidden />Sharing</span>}
                    </div>
                  </div>
                  {canAct && (
                    <MenuButton align="end"
                      trigger={(t) => <button type="button" {...t} aria-label={`Actions for ${x.name}`} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md text-muted hover:text-fg"><EllipsisVertical size={18} aria-hidden /></button>}
                      items={[
                        { label: "Mute", icon: <VolumeX size={16} aria-hidden />, onSelect: () => p.onMute(x.identity, x.name), hidden: !x.micOn },
                        { label: "Make co-host", icon: <Crown size={16} aria-hidden />, onSelect: () => p.onPromote(x.identity, x.name), hidden: !p.hostPower || x.role !== "guest" },
                        { label: "Remove from meeting", icon: <UserMinus size={16} aria-hidden />, danger: true, onSelect: () => p.onRemove(x.identity, x.name) },
                      ]} />
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </PanelShell>
  );
}

export function ChatPanel({ messages, onSend, onClose }: { messages: ChatMessage[]; onSend: (text: string) => Promise<void>; onClose: () => void }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [messages.length]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const t = text.trim(); if (!t) return;
    try { await onSend(t); setText(""); setError(null); } catch (err) { setError((err as Error).message); }
  }
  return (
    <PanelShell id="panel-chat" title="Chat" onClose={onClose}>
      <div role="log" aria-live="polite" aria-label="Chat messages" className="flex-1 overflow-y-auto p-3">
        {messages.length === 0 && <p className="text-sm text-muted">Messages are only visible to people in the meeting right now, and aren&apos;t saved.</p>}
        <ul className="flex flex-col gap-3">
          {messages.map((m) => (
            <li key={m.id} className={cx("flex flex-col gap-0.5", m.mine && "items-end")}>
              <span className="text-xs text-muted"><span dir="auto" className="[unicode-bidi:plaintext]">{m.mine ? "You" : m.name}</span> · {new Date(m.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
              {/* Chat text is rendered as plain text only: no HTML, no auto-linking. */}
              <span dir="auto" className={cx("max-w-full whitespace-pre-wrap break-words rounded-md px-3 py-2 text-sm [unicode-bidi:plaintext]", m.mine ? "bg-accent text-on-accent" : "bg-raised")}>{m.text}</span>
            </li>
          ))}
        </ul>
        <div ref={end} />
      </div>
      <form onSubmit={submit} className="flex flex-col gap-2 border-t border-border p-3">
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        <div className="flex gap-2">
          <label htmlFor="chat-input" className="sr-only">Message</label>
          <input id="chat-input" value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} autoComplete="off" placeholder="Send a message"
            className="min-h-11 min-w-0 flex-1 rounded-md border border-border bg-bg px-3 text-fg placeholder:text-muted" />
          <Button type="submit" variant="primary" aria-label="Send message" disabled={!text.trim()}><Send size={18} aria-hidden /></Button>
        </div>
      </form>
    </PanelShell>
  );
}
