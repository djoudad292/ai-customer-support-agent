'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Check, PackageSearch, X } from 'lucide-react';
import { API_BASE } from '../../lib/api';

type TrackResult = {
  found: boolean;
  error?: string;
  order?: {
    orderNumber: string;
    status: string;
    total: number;
    currency: string;
    trackingNumber: string | null;
    items: any[];
    createdAt: string;
    stepIndex: number;
  };
};

const STAGES = ['Order placed', 'Processing', 'Shipped', 'Delivered'];

function Header({ current }: { current: 'track' | 'book' }) {
  const linkCls = 'whitespace-nowrap px-2 py-2 text-[13px] text-[var(--pub-ink-2)] hover:text-[var(--pub-ink)]';
  const activeCls = 'whitespace-nowrap rounded-md bg-[var(--pub-ink)] px-3 py-2 text-[13px] font-medium text-[var(--pub-panel)]';
  return (
    <header className="sticky top-0 z-40 border-b border-[var(--pub-line)] bg-[var(--pub-bg)]">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <Link href="/" className="whitespace-nowrap text-[15px] font-semibold tracking-tight text-[var(--pub-ink)]">
          SupportAI
        </Link>
        <nav className="flex shrink-0 items-center gap-1.5 sm:gap-3">
          <Link href="/try" className={linkCls}>Chat</Link>
          <Link href="/track" aria-current={current === 'track' ? 'page' : undefined} className={current === 'track' ? activeCls : linkCls}>Track order</Link>
          <Link href="/book" aria-current={current === 'book' ? 'page' : undefined} className={current === 'book' ? activeCls : linkCls}>Book a call</Link>
        </nav>
      </div>
    </header>
  );
}

export default function TrackPage() {
  const [number, setNumber] = useState('ORD-001');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<TrackResult | null>(null);

  async function lookup(n: string) {
    setLoading(true);
    setError('');
    setResult(null);
    try {
      const res = await fetch(`${API_BASE}/widget/orders/track?companyId=demo&orderNumber=${encodeURIComponent(n)}`);
      const data = await res.json().catch(() => ({ found: false, error: 'Request failed' }));
      setResult(data);
    } catch {
      setError('Could not reach the support service. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  const order = result?.found ? result.order : undefined;
  const cancelled = order?.status === 'cancelled';

  return (
    <div className="pub min-h-screen">
      <Header current="track" />
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
        <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--pub-accent)]">Order tracking</p>
        <h1 className="mt-3 text-[28px] font-semibold leading-[1.15] tracking-tight text-[var(--pub-ink)] sm:text-[36px]">
          Where is my order?
        </h1>
        <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-[var(--pub-ink-2)]">
          Enter your order number to see its status and tracking details — the same live data the chat widget uses.
        </p>

        <form
          className="mt-8 flex flex-col gap-2.5 sm:flex-row"
          onSubmit={(e) => { e.preventDefault(); lookup(number); }}
        >
          <label className="sr-only" htmlFor="orderNumber">Order number</label>
          <input
            id="orderNumber"
            value={number}
            onChange={(e) => setNumber(e.target.value)}
            placeholder="Order number (e.g. ORD-001)"
            className="w-full rounded-md border border-[var(--pub-line-strong)] bg-[var(--pub-panel)] px-3.5 py-2.5 text-[14px] text-[var(--pub-ink)] outline-none focus:border-[var(--pub-accent)]"
          />
          <button
            type="submit"
            disabled={loading || !number.trim()}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-md bg-[var(--pub-ink)] px-5 py-2.5 text-[14px] font-medium text-[var(--pub-panel)] disabled:opacity-50"
          >
            <PackageSearch className="h-4 w-4" />
            {loading ? 'Tracking…' : 'Track order'}
          </button>
        </form>
        <p className="mt-3 text-[12px] text-[var(--pub-ink-3)]">
          Demo order numbers: ORD-001 · ORD-002 · ORD-003
        </p>

        {error && <p className="mt-6 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-[14px] text-red-800">{error}</p>}

        {result && !result.found && (
          <p className="mt-6 rounded-md border border-[var(--pub-line-strong)] bg-[var(--pub-panel)] px-4 py-3 text-[14px] text-[var(--pub-ink-2)]">
            {result.error || 'Order not found.'} Check the number and try again.
          </p>
        )}

        {order && (
          <section className="mt-8 rounded-lg border border-[var(--pub-line)] bg-[var(--pub-panel)] p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-[17px] font-semibold text-[var(--pub-ink)]">{order.orderNumber}</h2>
                <p className="mt-1 text-[13px] text-[var(--pub-ink-3)]">
                  Placed {new Date(order.createdAt).toLocaleDateString()} · Total {order.total} {order.currency}
                </p>
              </div>
              <span className={`rounded-full px-3 py-1 text-[12px] font-medium ${cancelled ? 'bg-red-100 text-red-800' : 'bg-[var(--pub-accent)]/10 text-[var(--pub-accent)]'}`}>
                {order.status}
              </span>
            </div>

            {cancelled ? (
              <p className="mt-5 flex items-center gap-2 text-[14px] text-red-700"><X className="h-4 w-4" /> This order was cancelled.</p>
            ) : (
              <ol className="mt-6 grid grid-cols-4 gap-2">
                {STAGES.map((stage, i) => {
                  const done = i === 0 || order.stepIndex >= i;
                  const current = i === order.stepIndex + 1 && order.stepIndex >= 0;
                  return (
                    <li key={stage} className="flex flex-col items-center gap-1.5 text-center">
                      <span className={`flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-semibold ${done ? 'bg-[var(--pub-accent)] text-white' : current ? 'border-2 border-[var(--pub-accent)] text-[var(--pub-accent)]' : 'border border-[var(--pub-line-strong)] text-[var(--pub-ink-3)]'}`}>
                        {done ? <Check className="h-3.5 w-3.5" /> : i + 1}
                      </span>
                      <span className={`text-[11px] leading-tight ${done ? 'font-medium text-[var(--pub-ink)]' : 'text-[var(--pub-ink-3)]'}`}>{stage}</span>
                    </li>
                  );
                })}
              </ol>
            )}

            {order.trackingNumber && (
              <p className="mt-5 text-[13px] text-[var(--pub-ink-2)]">
                Tracking number: <span className="font-medium text-[var(--pub-ink)]">{order.trackingNumber}</span>
              </p>
            )}
            {order.items?.length > 0 && (
              <ul className="mt-4 space-y-1.5 border-t border-[var(--pub-line)] pt-4 text-[13px] text-[var(--pub-ink-2)]">
                {order.items.map((it: any, i: number) => (
                  <li key={i} className="flex justify-between gap-3">
                    <span>{it?.name || it?.title || it?.product || 'Item'}</span>
                    <span>x{it?.quantity ?? it?.qty ?? 1}</span>
                  </li>
                ))}
              </ul>
            )}
            <Link href="/try" className="mt-5 inline-block text-[13px] font-medium text-[var(--pub-accent)] underline underline-offset-2">
              Ask support about this order in chat
            </Link>
          </section>
        )}
      </main>
    </div>
  );
}
