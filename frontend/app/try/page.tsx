'use client';

import { useState } from "react";
import Link from "next/link";
import { DemoChatSlot } from "../../components/demo-chat-slot";

const tryThese = [
  "I need a refund for order #1234",
  "book me a call on Friday morning",
  "escalate this to a human agent",
];

export default function TryPage() {
  const [starter, setStarter] = useState("");
  return (
    <div className="pub min-h-screen">
      <header className="sticky top-0 z-40 border-b border-[var(--pub-line)] bg-[var(--pub-bg)]">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex shrink-0 items-baseline gap-2.5">
            <img src="/logo.png" alt="" className="h-8 w-8 rounded-lg" />
            <span className="whitespace-nowrap text-[15px] font-semibold tracking-tight text-[var(--pub-ink)]">
              SupportAI
            </span>
            <span className="hidden whitespace-nowrap text-[11px] text-[var(--pub-ink-3)] sm:inline">
              AI customer support
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-3">
            <Link
              href="/"
              className="whitespace-nowrap px-2 py-2 text-[13px] text-[var(--pub-ink-2)] hover:text-[var(--pub-ink)]"
            >
              Home
            </Link>
            <Link
              href="/try"
              aria-current="page"
              className="whitespace-nowrap rounded-md bg-[var(--pub-ink)] px-3 py-2 text-[13px] font-medium text-[var(--pub-panel)]"
            >
              Try it
            </Link>
            <Link
              href="/track"
              className="hidden whitespace-nowrap px-2 py-2 text-[13px] text-[var(--pub-ink-2)] hover:text-[var(--pub-ink)] md:inline-block"
            >
              Track order
            </Link>
            <Link
              href="/book"
              className="hidden whitespace-nowrap px-2 py-2 text-[13px] text-[var(--pub-ink-2)] hover:text-[var(--pub-ink)] md:inline-block"
            >
              Book a call
            </Link>
            <Link
              href="/login"
              className="whitespace-nowrap rounded-md px-2 py-2 text-[13px] text-[var(--pub-ink-2)] hover:text-[var(--pub-ink)]"
            >
              Log in
            </Link>
            <Link
              href="/register"
              className="hidden whitespace-nowrap rounded-md border border-[var(--pub-line-strong)] px-3 py-2 text-[13px] font-medium text-[var(--pub-ink)] hover:bg-[var(--pub-panel)] sm:inline-block"
            >
              Create account
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-14">
        <div className="flex flex-col gap-8 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,44rem)] lg:gap-14">
          <div className="order-2 lg:order-1 lg:pr-2">
            <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--pub-accent)]">
              Live demo · no account needed
            </p>
            <h1 className="mt-3 text-[28px] font-semibold leading-[1.15] tracking-tight text-[var(--pub-ink)] sm:text-[40px]">
              Talk to the agent. No signup, no card.
            </h1>
            <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-[var(--pub-ink-2)]">
              This is the real chat. It answers from a knowledge base, opens
              tickets, checks orders, captures leads and hands the conversation
              to a person when it needs judgement. Rate any answer with thumbs
              up/down, email yourself the transcript, or write in French or
              Spanish — it replies in your language. Type a question below — the
              demo runs in a shared guest workspace with a fresh thread each
              visit.
            </p>

            <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:items-center">
              <Link
                href="#chat"
                className="inline-flex items-center justify-center rounded-md bg-[var(--pub-ink)] px-4 py-2.5 text-[14px] font-medium text-[var(--pub-panel)] hover:bg-[#2e2c28]"
              >
                Try it now — no signup
              </Link>
              <Link
                href="/"
                className="inline-flex items-center justify-center rounded-md border border-[var(--pub-line-strong)] px-4 py-2.5 text-[14px] font-medium text-[var(--pub-ink)] hover:bg-[var(--pub-panel)]"
              >
                Back to the overview
              </Link>
            </div>

            <p className="mt-4 max-w-lg text-[12px] leading-relaxed text-[var(--pub-ink-3)]">
              Suggested prompts to start with:
            </p>
            <ul className="mt-2 flex flex-wrap gap-2">
              {tryThese.map((t) => (
                <li key={t}>
                  <button
                    type="button"
                    onClick={() => {
                      setStarter(t);
                      document
                        .getElementById("chat")
                        ?.scrollIntoView({ behavior: "smooth" });
                    }}
                    className="inline-block cursor-pointer rounded-md border border-[var(--pub-line-strong)] bg-[var(--pub-panel)] px-3 py-1.5 text-[13px] text-[var(--pub-ink-2)] hover:text-[var(--pub-ink)]"
                  >
                    {t}
                  </button>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-[13px] text-[var(--pub-ink-2)]">
              Or skip the chat:{" "}
              <Link href="/track" className="font-medium text-[var(--pub-accent)] underline underline-offset-2">track your order</Link>
              {" · "}
              <Link href="/book" className="font-medium text-[var(--pub-accent)] underline underline-offset-2">book a call</Link>
            </p>
          </div>

          <div id="chat" className="order-1 scroll-mt-20 lg:order-2 lg:pt-4">
            <DemoChatSlot starter={starter} />
            <p className="mt-2 text-[11px] leading-relaxed text-[var(--pub-ink-3)]">
              Worth trying:{" "}
              {tryThese.map((t, i) => (
                <span key={t}>
                  {i > 0 && " · "}
                  <span className="text-[var(--pub-ink-2)]">&ldquo;{t}&rdquo;</span>
                </span>
              ))}
            </p>
          </div>
        </div>
      </main>

      <footer className="border-t border-[var(--pub-line)]">
        <div className="mx-auto flex max-w-6xl flex-col gap-1 px-4 py-6 text-[11px] leading-5 text-[var(--pub-ink-3)] sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <span>SupportAI &middot; Next.js, NestJS, Postgres + pgvector, LangGraph</span>
          <span>
            Built by{" "}
            <a
              href="https://djaouad.is-a.dev"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[var(--pub-ink-2)] underline decoration-[var(--pub-line-strong)] underline-offset-2 hover:text-[var(--pub-ink)]"
            >
              Djaouad Frih
            </a>{" "}
            &middot; djaouad.is-a.dev
          </span>
        </div>
      </footer>
    </div>
  );
}