import { Controller, Get, Post, Body, Query, Req, Res, HttpStatus, HttpCode } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { WidgetChatService } from './widget-chat.service';

@ApiTags('Widget')
@Controller('widget')
export class WidgetChatController {
  constructor(private widgetChat: WidgetChatService) {}

  /**
   * In-memory per-IP sliding-window limiter (60s). This backend has no
   * throttler package; on serverless the map is per-instance, which still
   * stops single-source abuse loops draining LLM/TTS credits. Polls get a
   * generous limit (2s widget polling = ~30/min per client).
   */
  private hits = new Map<string, number[]>();

  private limited(key: string, limit: number): boolean {
    const now = Date.now();
    const arr = (this.hits.get(key) || []).filter((t) => now - t < 60000);
    arr.push(now);
    if (this.hits.size > 2000) this.hits.clear();
    this.hits.set(key, arr);
    return arr.length > limit;
  }

  private ipOf(req: any): string {
    const fwd = req?.headers?.['x-forwarded-for'];
    return String(req?.ip || (Array.isArray(fwd) ? fwd[0] : fwd)?.split(',')[0] || 'unknown').trim();
  }

  /**
   * Stateless guest chat used by the embeddable widget iframe and the
   * prior-auth demo when no long-lived socket is available (serverless).
   * Payload shape is identical to the WebSocket `message` / `error` frames.
   */
  @Post('chat')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Guest chat turn over REST' })
  async chat(
    @Req() req: any,
    @Body()
    body: { companyId?: string; conversationId?: string | null; message?: string },
  ) {
    if (this.limited(`chat:${this.ipOf(req)}`, 30)) {
      return { type: 'error', content: 'Too many messages — please wait a moment and try again.', code: 'RATE_LIMITED' };
    }
    return this.widgetChat.run({
      companyId: body?.companyId,
      conversationId: body?.conversationId ?? null,
      message: typeof body?.message === 'string' ? body.message : '',
    });
  }

  /**
   * REST poll feed (serverless has no WebSockets): the widget polls every
   * ~2s in REST mode so agent/human messages arrive without a page reload.
   */
  @Get('poll')
  @ApiOperation({ summary: 'Poll for new conversation messages' })
  poll(
    @Req() req: any,
    @Query('companyId') companyId: string,
    @Query('conversationId') conversationId: string,
    @Query('since') since?: string,
  ) {
    if (this.limited(`poll:${this.ipOf(req)}`, 180)) {
      return { messages: [], latestId: null };
    }
    return this.widgetChat.poll(companyId || '', conversationId || '', since);
  }

  /**
   * Cloned-voice TTS for spoken widget replies (env-gated). 404 when no
   * provider is configured — the widget then falls back to browser voice.
   */
  @Post('tts')
  @ApiOperation({ summary: 'Synthesize speech in the cloned voice' })
  async tts(@Req() req: any, @Body('text') text: unknown, @Res() res: any): Promise<void> {
    if (this.limited(`tts:${this.ipOf(req)}`, 15)) {
      res.status(429).json({ message: 'Too many voice requests — please wait a moment' });
      return;
    }
    const clean = typeof text === 'string' ? text.trim() : '';
    if (!clean || clean.length > 500) {
      res.status(400).json({ message: 'A non-empty text (max 500 characters) is required' });
      return;
    }
    const audio = await this.widgetChat.synthesizeSpeech(clean);
    if (!audio) {
      res.status(404).json({ disabled: true, message: 'Voice clone is not configured on this deployment' });
      return;
    }
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'no-store');
    res.send(audio);
  }
}
