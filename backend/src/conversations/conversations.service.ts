import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { WidgetGateway } from '../gateway/widget.gateway';

const TAKEOVER_TEXT = 'A human agent has joined this conversation. The AI is paused while the agent helps you.';
const RESUMED_TEXT = 'The AI assistant is back in this conversation.';

@Injectable()
export class ConversationsService {
  constructor(
    private prisma: PrismaService,
    private gateway: WidgetGateway,
  ) {}

  async findAll(companyId: string, query?: { status?: string; page?: number; limit?: number }) {
    const page = query?.page || 1;
    const limit = query?.limit || 20;
    const where: any = { companyId };
    if (query?.status) where.status = query.status;

    const [items, total] = await Promise.all([
      this.prisma.conversation.findMany({
        where,
        include: {
          messages: { orderBy: { createdAt: 'desc' }, take: 1 },
          leads: true,
        },
        orderBy: { updatedAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.conversation.count({ where }),
    ]);

    return { items, total, page, limit };
  }

  async findOne(id: string, companyId?: string) {
    const conversation = await this.prisma.conversation.findFirst({
      where: companyId ? { id, companyId } : { id },
      include: {
        messages: { orderBy: { createdAt: 'asc' } },
        leads: true,
      },
    });
    if (!conversation) throw new NotFoundException('Conversation not found');
    return conversation;
  }

  async updateStatus(id: string, status: string, companyId?: string) {
    return this.prisma.conversation.update({
      where: companyId ? { id, companyId } : { id },
      data: { status },
    });
  }

  private async ownedConversation(companyId: string, id: string) {
    const conversation = await this.prisma.conversation.findFirst({
      where: { id, companyId },
      include: {
        messages: { orderBy: { createdAt: 'desc' }, take: 30 },
      },
    });
    if (!conversation) throw new NotFoundException('Conversation not found');
    return conversation;
  }

  private takeoverActive(messages: any[]): boolean {
    // ownedConversation loads messages newest-first, so the first matching
    // system flag IS the latest one (no reverse here, unlike AgentService).
    const latest = messages.find(
      (m: any) => m.senderType === 'system' && typeof m.metadata?.agentTakeover === 'boolean',
    );
    return latest?.metadata?.agentTakeover === true;
  }

  private notify(companyId: string, conversationId: string, payload: any) {
    try {
      this.gateway?.broadcastConversation(companyId, conversationId, payload);
    } catch {
      // Live push is best-effort; the widget poll feed reads the same rows.
    }
  }

  private async postSystem(companyId: string, conversationId: string, content: string, metadata: any) {
    const message: any = await this.prisma.message.create({
      data: {
        id: crypto.randomUUID(),
        conversationId,
        senderType: 'system',
        senderId: 'admin',
        content,
        metadata: metadata as any,
      },
    });
    this.notify(companyId, conversationId, {
      type: 'message', conversationId, senderType: 'system', senderId: 'admin', content,
    });
    return message;
  }

  /** Human agent joins the thread; the AI pauses (see AgentService.chat). */
  async takeover(companyId: string, id: string, agentLabel?: string) {
    await this.ownedConversation(companyId, id);
    const message = await this.postSystem(companyId, id, TAKEOVER_TEXT, { agentTakeover: true });
    const conversation: any = await this.prisma.conversation.update({
      where: { id },
      data: { status: 'agent_active', handledBy: String(agentLabel || 'Support agent').slice(0, 120) },
    });
    return { ok: true, conversationId: id, status: conversation.status, message };
  }

  /** Hand the thread back to the AI. */
  async resumeAi(companyId: string, id: string) {
    await this.ownedConversation(companyId, id);
    const message = await this.postSystem(companyId, id, RESUMED_TEXT, { agentTakeover: false, resumed: true });
    const conversation: any = await this.prisma.conversation.update({
      where: { id },
      data: { status: 'active', handledBy: null },
    });
    return { ok: true, conversationId: id, status: conversation.status, message };
  }

  /** Send a message as the human agent (implicitly takes over if needed). */
  async sendAgentMessage(companyId: string, id: string, content: string, agentLabel?: string) {
    const clean = String(content || '').trim().slice(0, 2000);
    if (!clean) throw new BadRequestException('Message content is required');
    const conversation: any = await this.ownedConversation(companyId, id);
    if (!this.takeoverActive(conversation.messages)) {
      await this.postSystem(companyId, id, TAKEOVER_TEXT, { agentTakeover: true });
      await this.prisma.conversation.update({
        where: { id },
        data: { status: 'agent_active', handledBy: String(agentLabel || 'Support agent').slice(0, 120) },
      });
    }
    const message: any = await this.prisma.message.create({
      data: {
        id: crypto.randomUUID(),
        conversationId: id,
        senderType: 'agent',
        senderId: 'human-agent',
        content: clean,
        metadata: { agentLabel: String(agentLabel || 'Support agent').slice(0, 120) } as any,
      },
    });
    this.notify(companyId, id, {
      type: 'message', conversationId: id, senderType: 'agent', senderId: 'human-agent', content: clean,
    });
    return { ok: true, conversationId: id, message };
  }
}
