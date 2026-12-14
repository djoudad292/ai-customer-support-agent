import { Controller, Get, Post, Body, Query, Req, Res, HttpStatus, HttpCode } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { WidgetChatService } from './widget-chat.service';

@ApiTags('Widget')
@Controller('widget')
export class WidgetChatController {
  constructor(private widgetChat: WidgetChatService) {}

  /**
   * Per-IP sliding-window limiter backed by Postgres (rate_hits table via
   * WidgetChatService.rateLimited) — shared across instances and restarts,
   * unlike an in-memory map. Polls get a generous limit (2s widget polling
   * = ~30/min per client).
   */
  private limited(key: string, limit: number): Promise<boolean> {
    return this.widgetChat.rateLimited(key, limit);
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
    body: { companyId?: string; conversationId?: string | null; message?: string; locale?: string },
  ) {
    if (await this.limited(`chat:${this.ipOf(req)}`, 30)) {
      return { type: 'error', content: 'Too many messages — please wait a moment and try again.', code: 'RATE_LIMITED' };
    }
    return this.widgetChat.run({
      companyId: body?.companyId,
      conversationId: body?.conversationId ?? null,
      message: typeof body?.message === 'string' ? body.message : '',
      locale: typeof body?.locale === 'string' ? body.locale : undefined,
    });
  }

  /**
   * REST poll feed (serverless has no WebSockets): the widget polls every
   * ~2s in REST mode so agent/human messages arrive without a page reload.
   */
  @Get('poll')
  @ApiOperation({ summary: 'Poll for new conversation messages' })
  async poll(
    @Req() req: any,
    @Query('companyId') companyId: string,
    @Query('conversationId') conversationId: string,
    @Query('since') since?: string,
  ) {
    if (await this.limited(`poll:${this.ipOf(req)}`, 180)) {
      return { messages: [], latestId: null };
    }
    return this.widgetChat.poll(companyId || '', conversationId || '', since);
  }

  /** Public order tracking (/track page): safe order fields by number. */
  @Get('orders/track')
  @ApiOperation({ summary: 'Track an order by number' })
  async trackOrder(
    @Req() req: any,
    @Query('companyId') companyId: string,
    @Query('orderNumber') orderNumber: string,
  ) {
    if (await this.limited(`track:${this.ipOf(req)}`, 30)) return { found: false, error: 'Too many requests — please wait a moment' };
    return this.widgetChat.trackOrder(companyId || 'demo', orderNumber || '');
  }

  /** Public booking calendar availability (/book page). */
  @Get('booking/availability')
  @ApiOperation({ summary: 'Booking availability for the next days' })
  async bookingAvailability(@Req() req: any, @Query('companyId') companyId: string, @Query('days') days?: string) {
    if (await this.limited(`avail:${this.ipOf(req)}`, 60)) return { days: [] };
    return this.widgetChat.bookingAvailability(companyId || 'demo', Number(days) || 7);
  }

  /** Book a calendar slot from the public /book page. */
  @Post('booking')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Book a support call slot' })
  async book(
    @Req() req: any,
    @Body() body: { companyId?: string; name?: string; email?: string; startTime?: string; notes?: string },
  ) {
    if (await this.limited(`booking:${this.ipOf(req)}`, 10)) return { ok: false, error: 'Too many booking attempts — please wait a moment' };
    return this.widgetChat.bookAppointment(body?.companyId || 'demo', body || {});
  }

  /** CSAT thumbs up/down after an AI reply. */
  @Post('feedback')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Record reply feedback (CSAT)' })
  async feedback(
    @Req() req: any,
    @Body() body: { companyId?: string; conversationId?: string | null; messageId?: string | null; rating?: string; reason?: string },
  ) {
    if (await this.limited(`feedback:${this.ipOf(req)}`, 30)) return { ok: false, error: 'Too many requests — please wait a moment' };
    return this.widgetChat.submitFeedback(body || {});
  }

  /** Email the customer a copy of this conversation transcript. */
  @Post('transcript')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Email conversation transcript' })
  async transcript(
    @Req() req: any,
    @Body() body: { companyId?: string; conversationId?: string; email?: string },
  ) {
    if (await this.limited(`transcript:${this.ipOf(req)}`, 5)) return { ok: false, error: 'Too many requests — please wait a moment' };
    return this.widgetChat.emailTranscript(body || {});
  }

  /**
   * Cloned-voice TTS for spoken widget replies (env-gated). 404 when no
   * provider is configured — the widget then falls back to browser voice.
   */
  @Post('tts')
  @ApiOperation({ summary: 'Synthesize speech in the cloned voice' })
  async tts(@Req() req: any, @Body('text') text: unknown, @Res() res: any): Promise<void> {
    if (await this.limited(`tts:${this.ipOf(req)}`, 15)) {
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
