'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CalendarCheck, Check } from 'lucide-react';
import { API_BASE } from '../../lib/api';

type Slot = { startTime: string; label: string; available: boolean };
type Day = { date: string; label: string; slots: Slot[] };

function Header() {
  const linkCls = 'whitespace-nowrap px-2 py-2 text-[13px] text-[var(--pub-ink-2)] hover:text-[var(--pub-ink)]';
  return (
    <header className="sticky top-0 z-40 border-b border-[var(--pub-line)] bg-[var(--pub-bg)]">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <Link href="/" className="whitespace-nowrap text-[15px] font-semibold tracking-tight text-[var(--pub-ink)]">
          SupportAI
        </Link>
        <nav className="flex shrink-0 items-center gap-1.5 sm:gap-3">
          <Link href="/try" className={linkCls}>Chat</Link>
          <Link href="/track" className={linkCls}>Track order</Link>
          <Link href="/book" aria-current="page" className="whitespace-nowrap rounded-md bg-[var(--pub-ink)] px-3 py-2 text-[13px] font-medium text-[var(--pub-panel)]">Book a call</Link>
        </nav>
      </div>
    </header>
  );
}

export default function BookPage() {
  const [days, setDays] = useState<Day[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [dayIdx, setDayIdx] = useState(0);
  const [slot, setSlot] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    fetch(`${API_BASE}/widget/booking/availability?companyId=demo&days=7`)
      .then((r) => r.json())
      .then((d) => {
        const list: Day[] = d.days || [];
        setDays(list);
        const firstOpen = list.findIndex((day) => day.slots.some((s) => s.available));
        if (firstOpen >= 0) setDayIdx(firstOpen);
      })
      .catch(() => setError('Could not load availability. Please try again.'))
      .finally(() => setLoading(false));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!slot) { setError('Pick a time slot first.'); return; }
    setSubmitting(true);
    setError('');
    try {
      const res = await fetch(`${API_BASE}/widget/booking`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: 'demo', name, email, startTime: slot, notes }),
      });
      const data = await res.json().catch(() => ({ ok: false, error: 'Request failed' }));
      if (!data.ok) {
        setError(data.error || 'Booking failed. Please try again.');
        return;
      }
      setDone(data.appointment.startTime);
    } catch {
      setError('Could not reach the booking service. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  const day = days[dayIdx];

  return (
    <div className="pub min-h-screen">
      <Header />
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
        <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--pub-accent)]">Book a call</p>
        <h1 className="mt-3 text-[28px] font-semibold leading-[1.15] tracking-tight text-[var(--pub-ink)] sm:text-[36px]">
          Pick a time that suits you
        </h1>
        <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-[var(--pub-ink-2)]">
          Choose a day and an open slot (Africa/Algiers time). Your booking goes straight into the support dashboard.
        </p>

        {done ? (
          <section className="mt-8 rounded-lg border border-[var(--pub-line)] bg-[var(--pub-panel)] p-6 text-center">
            <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-[var(--pub-accent)]/10 text-[var(--pub-accent)]">
              <Check className="h-5 w-5" />
            </span>
            <h2 className="mt-4 text-[18px] font-semibold text-[var(--pub-ink)]">You’re booked</h2>
            <p className="mt-2 text-[14px] text-[var(--pub-ink-2)]">
              {new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Algiers' }).format(new Date(done))} (Africa/Algiers)
            </p>
            <p className="mt-1 text-[13px] text-[var(--pub-ink-3)]">We’ll confirm at {email}.</p>
            <Link href="/try" className="mt-4 inline-block text-[13px] font-medium text-[var(--pub-accent)] underline underline-offset-2">
              Back to chat
            </Link>
          </section>
        ) : (
          <>
            {loading && <p className="mt-8 text-[14px] text-[var(--pub-ink-3)]">Loading availability…</p>}
            {error && <p className="mt-6 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-[14px] text-red-800">{error}</p>}

            {!loading && days.length > 0 && (
              <form onSubmit={submit} className="mt-8">
                <div className="-mx-4 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
                  <div className="flex gap-2">
                    {days.map((d, i) => (
                      <button
                        key={d.date}
                        type="button"
                        onClick={() => { setDayIdx(i); setSlot(null); }}
                        className={`shrink-0 rounded-md border px-3.5 py-2 text-[13px] font-medium ${i === dayIdx ? 'border-[var(--pub-ink)] bg-[var(--pub-ink)] text-[var(--pub-panel)]' : 'border-[var(--pub-line-strong)] bg-[var(--pub-panel)] text-[var(--pub-ink-2)]'}`}
                      >
                        {d.label}
                      </button>
                    ))}
                  </div>
                </div>

                {day && (
                  <div className="mt-5 grid grid-cols-3 gap-2 sm:grid-cols-6">
                    {day.slots.length === 0 && <p className="col-span-full text-[13px] text-[var(--pub-ink-3)]">No open slots left this day.</p>}
                    {day.slots.map((s) => (
                      <button
                        key={s.startTime}
                        type="button"
                        disabled={!s.available}
                        onClick={() => setSlot(s.startTime)}
                        className={`rounded-md border py-2.5 text-[13px] font-medium ${slot === s.startTime ? 'border-[var(--pub-accent)] bg-[var(--pub-accent)] text-white' : s.available ? 'border-[var(--pub-line-strong)] bg-[var(--pub-panel)] text-[var(--pub-ink)] hover:border-[var(--pub-accent)]' : 'border-[var(--pub-line)] bg-[var(--pub-bg)] text-[var(--pub-ink-3)] line-through'}`}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                )}

                <div className="mt-6 grid gap-2.5 sm:grid-cols-2">
                  <input value={name} onChange={(e) => setName(e.target.value)} required placeholder="Your name" aria-label="Your name"
                    className="w-full rounded-md border border-[var(--pub-line-strong)] bg-[var(--pub-panel)] px-3.5 py-2.5 text-[14px] text-[var(--pub-ink)] outline-none focus:border-[var(--pub-accent)]" />
                  <input value={email} onChange={(e) => setEmail(e.target.value)} required type="email" placeholder="Email address" aria-label="Email address"
                    className="w-full rounded-md border border-[var(--pub-line-strong)] bg-[var(--pub-panel)] px-3.5 py-2.5 text-[14px] text-[var(--pub-ink)] outline-none focus:border-[var(--pub-accent)]" />
                </div>
                <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What is this about? (optional)" aria-label="Notes"
                  className="mt-2.5 w-full rounded-md border border-[var(--pub-line-strong)] bg-[var(--pub-panel)] px-3.5 py-2.5 text-[14px] text-[var(--pub-ink)] outline-none focus:border-[var(--pub-accent)]" />

                <button
                  type="submit"
                  disabled={submitting || !slot}
                  className="mt-4 inline-flex items-center gap-2 rounded-md bg-[var(--pub-ink)] px-5 py-2.5 text-[14px] font-medium text-[var(--pub-panel)] disabled:opacity-50"
                >
                  <CalendarCheck className="h-4 w-4" />
                  {submitting ? 'Booking…' : slot ? 'Confirm booking' : 'Pick a slot first'}
                </button>
              </form>
            )}
          </>
        )}
      </main>
    </div>
  );
}
