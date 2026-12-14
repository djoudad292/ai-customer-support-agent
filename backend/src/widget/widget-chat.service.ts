import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import { AgentService } from '../agent/agent.service';
import { PrismaService } from '../common/prisma.service';
import { KbSource } from '../knowledge-base/knowledge-base.service';

export interface WidgetChatPayload {
  type: 'message' | 'error';
  conversationId?: string | null;
  content: string;
  action?: string | null;
  actionSummary?: string;
  executed?: unknown[];
  cited?: boolean;
  /** 'vector' = pgvector cosine search, 'keyword-degraded' = no embeddings available. */
  retrievalMode?: string;
  /** Documents/criteria the answer was grounded in; empty when retrieval found nothing. */
  sources?: KbSource[];
  code?: string;
}

/**
 * One place where a guest chat turn is executed and shaped, shared by the
 * WebSocket gateway and the stateless REST endpoint. Serverless hosts have no
 * long-lived socket, so the REST path must produce the exact same payload the
 * widget clients already parse.
 */
@Injectable()
export class WidgetChatService {
  private logger = new Logger(WidgetChatService.name);
  private opsTablesReady = false;

  /** Persistent ops tables (rate-limit hits + TTS audio cache), created lazily. */
  private async ensureOpsTables(): Promise<void> {
    if (this.opsTablesReady) return;
    await this.prisma.$executeRaw`CREATE TABLE IF NOT EXISTS tts_cache (cache_key TEXT PRIMARY KEY, audio BYTEA NOT NULL, created_at TIMESTAMPTZ DEFAULT now())`;
    await this.prisma.$executeRaw`CREATE TABLE IF NOT EXISTS rate_hits (hit_key TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`;
    await this.prisma.$executeRaw`CREATE INDEX IF NOT EXISTS rate_hits_key_created_idx ON rate_hits (hit_key, created_at)`;
    await this.prisma.$executeRaw`CREATE TABLE IF NOT EXISTS chat_feedback (id TEXT PRIMARY KEY, company_id TEXT NOT NULL, conversation_id TEXT, message_id TEXT, rating TEXT NOT NULL, reason TEXT, created_at TIMESTAMPTZ DEFAULT now())`;
    await this.prisma.$executeRaw`CREATE INDEX IF NOT EXISTS chat_feedback_company_created_idx ON chat_feedback (company_id, created_at)`;
    await this.prisma.$executeRaw`CREATE TABLE IF NOT EXISTS email_transcripts (id TEXT PRIMARY KEY, company_id TEXT NOT NULL, conversation_id TEXT, email TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL, provider_message_id TEXT, error TEXT, created_at TIMESTAMPTZ DEFAULT now())`;
    this.opsTablesReady = true;
  }

  /**
   * DB-backed sliding-window limiter (60s): counts survive restarts and are
   * shared across instances, unlike an in-memory map. Returns true when the
   * caller is over the limit (the current hit is counted either way).
   */
  async rateLimited(key: string, limit: number): Promise<boolean> {
    await this.ensureOpsTables();
    await this.prisma.$executeRaw`DELETE FROM rate_hits WHERE hit_key = ${key} AND created_at < now() - interval '60 seconds'`;
    await this.prisma.$executeRaw`INSERT INTO rate_hits (hit_key) VALUES (${key})`;
    const rows = await this.prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM rate_hits WHERE hit_key = ${key}`;
    return (rows[0]?.n ?? 0) > limit;
  }

  private async getTtsCache(cacheKey: string): Promise<Buffer | null> {
    await this.ensureOpsTables();
    const rows = await this.prisma.$queryRaw<{ audio: any }[]>`SELECT audio FROM tts_cache WHERE cache_key = ${cacheKey} LIMIT 1`;
    return rows[0]?.audio ? Buffer.from(rows[0].audio) : null;
  }

  private async setTtsCache(cacheKey: string, audio: Buffer): Promise<void> {
    await this.ensureOpsTables();
    await this.prisma.$executeRaw`INSERT INTO tts_cache (cache_key, audio) VALUES (${cacheKey}, ${audio}) ON CONFLICT (cache_key) DO NOTHING`;
  }

  constructor(
    private agentService: AgentService,
    private prisma: PrismaService,
  ) {}

  async run(opts: {
    companyId?: string | null;
    conversationId?: string | null;
    message: string;
    locale?: string;
  }): Promise<WidgetChatPayload> {
    const message = typeof opts.message === 'string' ? opts.message.trim() : '';
    const companyId = typeof opts.companyId === 'string' ? opts.companyId : '';
    if (!companyId) {
      return { type: 'error', content: 'Missing company', code: 'BAD_REQUEST' };
    }
    if (!message) {
      return { type: 'error', content: 'Please type a message.', code: 'EMPTY_MESSAGE' };
    }

    const conversationId = await this.resolveOwnedConversation(companyId, opts.conversationId);

    try {
      const result = await this.agentService.chat(
        companyId,
        conversationId || crypto.randomUUID(),
        message,
        opts.locale,
      );

      // Cited = response references sourced rules (criterion/page/section markers).
      const cited = /(criteri|§\s*|page\s+\d|section\s+[a-z]|[MBR]-\d)/i.test(
        result.response || '',
      );

      return {
        type: 'message',
        conversationId: result.conversationId,
        content: result.response,
        action: result.action || null,
        actionSummary: result.actionSummary || '',
        executed: Array.isArray(result.executed) ? (result.executed as unknown[]) : [],
        cited,
        retrievalMode: result.retrievalMode || 'unknown',
        sources: Array.isArray(result.sources) ? result.sources : [],
      };
    } catch (err) {
      const code = (err as Error).message || '';
      this.logger.error(`Widget chat failed: ${code}`);
      // Distinct honest errors (frontend retries on these) instead of one
      // generic message that hides whether it is data or provider failure.
      const content = code.includes('NO_CRITERIA')
        ? 'No criteria documents are loaded for this evaluation yet. Please retry in a minute or book a live run.'
        : 'Sorry, something went wrong. Please try again.';
      return { type: 'error', content, code };
    }
  }

  /**
   * Guest isolation, stateless edition: a client-supplied id is only honoured
   * when that conversation actually belongs to the company the caller claims.
   * Anything else starts a fresh thread instead of appending to a foreign one.
   * Public because the socket gateway validates `join` with this same rule —
   * one ownership check, two transports.
   */
  /**
   * REST poll feed for serverless hosts (no WebSockets): the widget polls
   * every ~2s with the last message id it has seen; the server returns only
   * newer messages plus the current latest id (used to skip backlog on the
   * first poll). Same ownership rule as chat.
   */
  async poll(companyId: string, conversationId: string, sinceId?: string) {
    const owned = await this.resolveOwnedConversation(companyId, conversationId);
    if (!owned) return { messages: [] as any[], latestId: null as string | null };
    const desc = await this.prisma.message.findMany({
      where: { conversationId: owned },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    const asc = desc.reverse();
    const latestId = asc.length ? asc[asc.length - 1].id : null;
    let fresh = asc;
    if (sinceId) {
      const idx = asc.findIndex((m: any) => m.id === sinceId);
      fresh = idx >= 0 ? asc.slice(idx + 1) : asc;
    }
    return {
      messages: fresh.map((m: any) => ({
        id: m.id,
        senderType: m.senderType,
        senderId: m.senderId || null,
        metadata: m.metadata || null,
        content: m.content,
        createdAt: m.createdAt,
      })),
      latestId,
    };
  }

  /**
   * Cloned-voice TTS for widget spoken replies. Fish Audio clone preferred
   * (free tier), ElevenLabs fallback; generated audio is cached in memory
   * by (provider, voice, text) so repeated replies never re-spend credits.
   * Returns null when no provider is configured (widget falls back to the
   * browser's built-in voice).
   */
  async synthesizeSpeech(text: string): Promise<Buffer | null> {
    const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 500);
    if (!clean) return null;
    const fishKey = process.env.FISH_API_KEY;
    const fishVoice = process.env.FISH_VOICE_ID;
    const elKey = process.env.ELEVENLABS_API_KEY;
    const elVoice = process.env.ELEVENLABS_VOICE_ID;
    const provider = fishKey && fishVoice ? 'fish' : elKey && elVoice ? 'elevenlabs' : null;
    if (!provider) return null;

    const cacheKey = createHash('sha256')
      .update(`${provider}:${provider === 'fish' ? fishVoice : elVoice}:${clean}`)
      .digest('hex');
    const hit = await this.getTtsCache(cacheKey).catch(() => null);
    if (hit) return hit;

    let audio: Buffer;
    if (provider === 'fish') {
      const res = await fetch('https://api.fish.audio/v1/tts', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${fishKey}`,
          'Content-Type': 'application/json',
          model: process.env.FISH_MODEL_ID || 's3-pro-free',
        },
        body: JSON.stringify({ text: clean, reference_id: fishVoice, format: 'mp3' }),
      });
      if (!res.ok) throw new Error(`Fish TTS HTTP ${res.status}: ${(await res.text()).slice(0, 150)}`);
      audio = Buffer.from(await res.arrayBuffer());
    } else {
      const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(elVoice!)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'audio/mpeg', 'xi-api-key': elKey! },
        body: JSON.stringify({
          text: clean,
          model_id: process.env.ELEVENLABS_MODEL_ID || 'eleven_multilingual_v2',
          voice_settings: { stability: 0.5, similarity_boost: 0.75 },
        }),
      });
      if (!res.ok) throw new Error(`ElevenLabs TTS HTTP ${res.status}: ${(await res.text()).slice(0, 150)}`);
      audio = Buffer.from(await res.arrayBuffer());
    }

    await this.setTtsCache(cacheKey, audio).catch(() => undefined);
    return audio;
  }

  /** CSAT thumbs up/down from the widget. Stored per company for analytics. */
  async submitFeedback(opts: {
    companyId?: string;
    conversationId?: string | null;
    messageId?: string | null;
    rating?: string;
    reason?: string;
  }) {
    const companyId = String(opts.companyId || '');
    const rating = opts.rating === 'up' || opts.rating === 'down' ? opts.rating : null;
    if (!companyId || !rating) return { ok: false, error: 'Rating must be up or down' };
    let conversationId: string | null = null;
    if (opts.conversationId) {
      const owned = await this.resolveOwnedConversation(companyId, opts.conversationId);
      if (!owned) return { ok: false, error: 'Conversation not found' };
      conversationId = owned;
    }
    await this.ensureOpsTables();
    await this.prisma.$executeRaw`INSERT INTO chat_feedback (id, company_id, conversation_id, message_id, rating, reason) VALUES (${crypto.randomUUID()}, ${companyId}, ${conversationId}, ${opts.messageId || null}, ${rating}, ${String(opts.reason || '').slice(0, 500) || null})`;
    return { ok: true };
  }

  /** Public order tracking for the /track page (safe fields only). */
  async trackOrder(companyId: string, orderNumber: string) {
    const num = String(orderNumber || '').trim().slice(0, 64);
    if (!companyId || !num) return { found: false, error: 'Order number is required' };
    const order: any = await this.prisma.order.findFirst({ where: { companyId, orderNumber: num } });
    if (!order) return { found: false, error: 'Order not found' };
    const steps = ['processing', 'shipped', 'delivered'];
    const idx = order.status === 'cancelled' ? -1 : steps.indexOf(order.status === 'in_transit' ? 'shipped' : order.status);
    return {
      found: true,
      order: {
        orderNumber: order.orderNumber,
        status: order.status,
        total: order.total,
        currency: order.currency,
        trackingNumber: order.trackingNumber || null,
        items: Array.isArray(order.items) ? order.items : [],
        createdAt: order.createdAt,
        updatedAt: order.updatedAt,
        stepIndex: idx,
        steps,
      },
    };
  }

  private algeriaToday(): { y: number; mo: number; d: number } {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Algiers', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(new Date());
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value || 0);
    return { y: get('year'), mo: get('month'), d: get('day') };
  }

  /** Public booking calendar: next `days` days of Africa/Algiers slots. */
  async bookingAvailability(companyId: string, days = 7) {
    const n = Math.min(14, Math.max(1, Number(days) || 7));
    const hours = [9, 10, 11, 14, 15, 16];
    const { y, mo, d } = this.algeriaToday();
    const rangeStart = new Date(Date.UTC(y, mo - 1, d));
    const rangeEnd = new Date(Date.UTC(y, mo - 1, d + n + 1));
    const existing = await this.prisma.appointment.findMany({
      where: { companyId, status: { not: 'cancelled' }, startTime: { gte: rangeStart, lt: rangeEnd } },
      select: { startTime: true },
    });
    const booked = new Set(existing.map((a: any) => new Date(a.startTime).toISOString()));
    const nowPlus = Date.now() + 30 * 60 * 1000;
    const dayList = [];
    for (let off = 0; off < n; off++) {
      const base = new Date(Date.UTC(y, mo - 1, d + off));
      const slots = hours
        .map((h) => new Date(Date.UTC(y, mo - 1, d + off, h - 1)))
        .filter((s) => s.getTime() > nowPlus)
        .map((s) => ({
          startTime: s.toISOString(),
          label: `${String(s.getUTCHours() + 1).padStart(2, '0')}:00`,
          available: !booked.has(s.toISOString()),
        }));
      dayList.push({
        date: base.toISOString().slice(0, 10),
        label: base.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }),
        slots,
      });
    }
    return { companyId, timezone: 'Africa/Algiers', days: dayList };
  }

  /** Book one calendar slot (30 min). Validates slot shape + not already taken. */
  async bookAppointment(companyId: string, input: { name?: string; email?: string; startTime?: string; notes?: string }) {
    const name = String(input?.name || '').trim().slice(0, 120);
    const email = String(input?.email || '').trim().slice(0, 160);
    const start = new Date(String(input?.startTime || ''));
    if (!companyId || !name || !/.+@.+\..+/.test(email) || Number.isNaN(start.getTime())) {
      return { ok: false, error: 'Name, a valid email and a time slot are required' };
    }
    if (start.getTime() <= Date.now() + 5 * 60 * 1000) return { ok: false, error: 'That time has already passed' };
    const localHour = start.getUTCHours() + 1;
    if (start.getUTCMinutes() !== 0 || ![9, 10, 11, 14, 15, 16].includes(localHour)) {
      return { ok: false, error: 'Please pick one of the available time slots' };
    }
    const clash = await this.prisma.appointment.findFirst({
      where: { companyId, startTime: start, status: { not: 'cancelled' } },
      select: { id: true },
    });
    if (clash) return { ok: false, error: 'That slot was just taken — please pick another time' };
    const appt: any = await this.prisma.appointment.create({
      data: {
        id: crypto.randomUUID(),
        companyId,
        customerName: name,
        customerEmail: email,
        title: 'Support call',
        notes: String(input?.notes || '').slice(0, 500) || null,
        startTime: start,
        endTime: new Date(start.getTime() + 30 * 60 * 1000),
        status: 'confirmed',
      },
    });
    return {
      ok: true,
      appointment: { id: appt.id, startTime: appt.startTime, endTime: appt.endTime, status: appt.status },
    };
  }

  /**
   * Email the conversation transcript to the customer. Sent via Resend when
   * RESEND_API_KEY + MAIL_FROM are configured; otherwise the transcript is
   * stored with status 'queued' (never reported as sent when it was not).
   */
  async emailTranscript(opts: { companyId?: string; conversationId?: string; email?: string }) {
    const companyId = String(opts.companyId || '');
    const email = String(opts.email || '').trim().slice(0, 160);
    if (!/.+@.+\..+/.test(email)) return { ok: false, error: 'A valid email is required' };
    const owned = await this.resolveOwnedConversation(companyId, opts.conversationId);
    if (!owned) return { ok: false, error: 'Conversation not found' };
    const messages = await this.prisma.message.findMany({
      where: { conversationId: owned }, orderBy: { createdAt: 'asc' },
    });
    const tickets = await this.prisma.ticket.findMany({
      where: { conversationId: owned }, orderBy: { createdAt: 'asc' }, select: { ticketNumber: true, status: true },
    });
    const subject = 'Your SupportAI conversation transcript';
    const lines = messages.map((m: any) => {
      const who = m.senderType === 'customer' ? 'You' : m.senderType === 'agent' && m.senderId === 'human-agent' ? 'Agent' : m.senderType === 'system' ? 'System' : 'AI Support';
      return `[${who}] ${m.content}`;
    });
    const ticketLine = tickets.length ? `\nTickets: ${tickets.map((t: any) => `${t.ticketNumber} (${t.status})`).join(', ')}` : '';
    const body = `Here is a copy of your SupportAI conversation.\n${ticketLine}\n\n${lines.join('\n\n')}\n`;
    let status = 'queued';
    let providerId: string | null = null;
    let error: string | null = null;
    const resendKey = process.env.RESEND_API_KEY;
    const mailFrom = process.env.MAIL_FROM;
    if (resendKey && mailFrom) {
      try {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ from: mailFrom, to: [email], subject, text: body }),
        });
        const data: any = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(`Resend HTTP ${res.status}: ${JSON.stringify(data).slice(0, 150)}`);
        status = 'sent';
        providerId = data.id || null;
      } catch (e) {
        status = 'failed';
        error = String((e as Error).message || e).slice(0, 300);
        this.logger.error(`Transcript email failed: ${error}`);
      }
    } else {
      error = 'email_not_configured';
    }
    await this.ensureOpsTables();
    const id = crypto.randomUUID();
    await this.prisma.$executeRaw`INSERT INTO email_transcripts (id, company_id, conversation_id, email, subject, body, status, provider_message_id, error) VALUES (${id}, ${companyId}, ${owned}, ${email}, ${subject}, ${body}, ${status}, ${providerId}, ${error})`;
    return { ok: true, status, transcriptId: id };
  }

  async resolveOwnedConversation(
    companyId: string,
    conversationId: unknown,
  ): Promise<string | undefined> {
    if (typeof conversationId !== 'string' || !conversationId) return undefined;
    const conversation = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { companyId: true },
    });
    return conversation && conversation.companyId === companyId
      ? conversationId
      : undefined;
  }
}
