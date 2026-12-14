"use client";
import { useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/api";
import { Card, Badge, Button, Spinner, EmptyState, ErrorBanner } from "@supportai/ui/web";

interface Message {
  id: string;
  senderType: string;
  senderId?: string | null;
  metadata?: any;
  content: string;
  createdAt: string;
}

interface Conversation {
  id: string;
  title: string;
  status: string;
  handledBy?: string | null;
  createdAt: string;
  updatedAt: string;
  messages?: Message[];
}

export default function Conversations() {
  const [items, setItems] = useState<Conversation[]>([]);
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [thread, setThread] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const threadRef = useRef<HTMLDivElement>(null);

  function load() {
    setLoading(true);
    apiFetch<{ items: Conversation[] }>(`/conversations${status ? `?status=${status}` : ""}`)
      .then((data) => setItems(data.items || []))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }

  function loadThread(id: string) {
    return apiFetch<any>(`/conversations/${id}`)
      .then((data) => setThread(data.messages || []))
      .catch((e) => setError(e.message));
  }

  useEffect(() => {
    load();
  }, [status]);

  useEffect(() => {
    if (!selectedId) return;
    loadThread(selectedId);
    const t = setInterval(() => loadThread(selectedId), 5000);
    return () => clearInterval(t);
  }, [selectedId]);

  useEffect(() => {
    const el = threadRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [thread]);

  const takeoverActive = (() => {
    const sys = [...thread].reverse().find((m) => m.senderType === "system" && typeof m.metadata?.agentTakeover === "boolean");
    return sys?.metadata?.agentTakeover === true;
  })();

  async function act(path: string, body?: any, okMsg?: string) {
    if (!selectedId) return;
    setBusy(true);
    setError("");
    try {
      await apiFetch(path, { method: "POST", body: JSON.stringify(body || {}) });
      if (okMsg) setNotice(okMsg);
      await loadThread(selectedId);
      load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const statusTones: Record<string, "success" | "neutral" | "warning" | "primary"> = {
    active: "success",
    agent_active: "primary",
    closed: "neutral",
    escalated: "warning",
  };

  return (
    <div>
      <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight">Conversations</h1>
        <div className="flex flex-wrap gap-2">
          {["", "active", "agent_active", "escalated", "closed"].map((s) => (
            <Button key={s || "all"} variant={status === s ? "primary" : "outline"} size="sm" onClick={() => setStatus(s)}>
              {s === "" ? "All" : s === "agent_active" ? "With agent" : s[0].toUpperCase() + s.slice(1)}
            </Button>
          ))}
        </div>
      </div>
      {error && <ErrorBanner message={error} />}
      {notice && <p className="mb-4 rounded-lg border border-border bg-surface-alt px-3 py-2 text-sm text-fg-secondary">{notice}</p>}
      {loading ? (
        <Spinner label="Loading conversations..." />
      ) : items.length === 0 ? (
        <EmptyState title="No conversations yet" subtitle="Conversations will appear here when users interact with your AI agent." />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
          <div className="space-y-3">
            {items.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => { setSelectedId(c.id); setNotice(""); }}
                className={`block w-full text-left rounded-xl border bg-surface p-4 transition-colors hover:border-border-strong ${selectedId === c.id ? "border-primary" : "border-border"}`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="font-medium truncate flex-1 text-fg">{c.title || "Untitled conversation"}</div>
                  <Badge tone={statusTones[c.status] || "primary"}>{c.status === "agent_active" ? "Agent active" : c.status}</Badge>
                </div>
                <div className="mt-2 flex items-center justify-between text-xs text-muted gap-2">
                  <span className="truncate flex-1">{c.messages && c.messages.length > 0 ? c.messages[0].content.slice(0, 80) : "No messages"}</span>
                  <span className="shrink-0 text-[10px]">{new Date(c.updatedAt).toLocaleDateString()}</span>
                </div>
              </button>
            ))}
          </div>

          <Card className="p-4 sm:p-5">
            {!selectedId ? (
              <EmptyState title="Select a conversation" subtitle="Pick a thread to read it, take over from the AI, or reply as the human agent." />
            ) : (
              <>
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  {takeoverActive ? (
                    <Button variant="outline" size="sm" disabled={busy} onClick={() => act(`/conversations/${selectedId}/resume-ai`, {}, "AI is back on this thread.")}>
                      Resume AI
                    </Button>
                  ) : (
                    <Button variant="primary" size="sm" disabled={busy} onClick={() => act(`/conversations/${selectedId}/takeover`, {}, "You took over this thread. The AI is paused.")}>
                      Take over
                    </Button>
                  )}
                  <span className="text-xs text-muted">
                    {takeoverActive ? "AI paused — you are replying as the agent." : "AI is answering this thread."}
                  </span>
                </div>

                <div ref={threadRef} className="h-[380px] space-y-2.5 overflow-y-auto rounded-lg border border-border bg-surface-alt p-3">
                  {thread.length === 0 && <p className="text-sm text-muted">No messages yet.</p>}
                  {thread.map((m) => {
                    if (m.senderType === "system") {
                      return <p key={m.id} className="mx-auto w-fit max-w-[90%] rounded-full border border-border px-3 py-1 text-center text-[11px] text-muted">{m.content}</p>;
                    }
                    const mine = m.senderType === "customer";
                    const label = mine ? "Customer" : m.senderId === "human-agent" ? "Agent (you)" : "AI Support";
                    return (
                      <div key={m.id} className={`flex flex-col ${mine ? "items-end" : "items-start"}`}>
                        <span className="mb-0.5 px-1 text-[10px] font-medium uppercase tracking-wide text-muted">{label}</span>
                        <div className={`max-w-[85%] whitespace-pre-wrap rounded-xl px-3 py-2 text-sm ${mine ? "bg-primary text-white" : m.senderId === "human-agent" ? "border border-border bg-surface text-fg" : "bg-surface-hover text-fg"}`}>
                          {m.content}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <form
                  className="mt-3 flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    act(`/conversations/${selectedId}/agent-message`, { content: draft }, "Message sent to the customer.").then(() => setDraft(""));
                  }}
                >
                  <input
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder={takeoverActive ? "Reply as the agent…" : "Reply as agent (this takes over the thread)…"}
                    aria-label="Reply as agent"
                    className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-fg outline-none focus:border-primary"
                  />
                  <Button type="submit" variant="primary" size="sm" disabled={busy || !draft.trim()}>
                    Send
                  </Button>
                </form>
              </>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
