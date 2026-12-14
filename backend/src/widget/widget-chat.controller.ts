import { Controller, Get, Post, Body, Query, Res, HttpStatus, HttpCode } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { WidgetChatService } from './widget-chat.service';

@ApiTags('Widget')
@Controller('widget')
export class WidgetChatController {
  constructor(private widgetChat: WidgetChatService) {}

  /**
   * Stateless guest chat used by the embeddable widget iframe and the
   * prior-auth demo when no long-lived socket is available (serverless).
   * Payload shape is identical to the WebSocket `message` / `error` frames.
   */
  @Post('chat')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Guest chat turn over REST' })
  async chat(
    @Body()
    body: { companyId?: string; conversationId?: string | null; message?: string },
  ) {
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
    @Query('companyId') companyId: string,
    @Query('conversationId') conversationId: string,
    @Query('since') since?: string,
  ) {
    return this.widgetChat.poll(companyId || '', conversationId || '', since);
  }

  /**
   * Cloned-voice TTS for spoken widget replies (env-gated). 404 when no
   * provider is configured — the widget then falls back to browser voice.
   */
  @Post('tts')
  @ApiOperation({ summary: 'Synthesize speech in the cloned voice' })
  async tts(@Body('text') text: unknown, @Res() res: any): Promise<void> {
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
