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
