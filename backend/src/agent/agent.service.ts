import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../common/prisma.service';
import { detectLanguage, LANGUAGE_NAMES, takeoverHoldingReply } from '../common/language';
import { AgentGraph } from './agent.graph';
import { KnowledgeBaseService, KbSource } from '../knowledge-base/knowledge-base.service';

/**
 * Folds every yielded stream chunk ({ [nodeName]: partialState }) into a single
 * object. chat() only needs scalar/`executed` fields from this fold; message
 * history is read from the DB, so `messages` replacement across chunks is
 * irrelevant. Values undefined/null do NOT overwrite an existing key.
 */
/**
 * Prisma's Json column wants plain JSON values; KbSource is JSON-shaped but
 * typed without index signatures, so the conversion happens exactly here —
 * one cast at the storage boundary instead of `any` spreading everywhere.
 */
function sourcesMetadata(sources: KbSource[]): Prisma.InputJsonValue | undefined {
  if (!sources.length) return undefined;
  return JSON.parse(JSON.stringify({ sources })) as Prisma.InputJsonValue;
}

export function accumulateGraphState(updates: Record<string, any>[]): Record<string, any> {
  const state: Record<string, any> = {};
  for (const chunk of updates) {
    for (const nodeKey of Object.keys(chunk)) {
      const value = chunk[nodeKey];
      if (value && typeof value === 'object') {
        Object.assign(state, value);
      } else if (value !== undefined && value !== null) {
        state[nodeKey] = value;
      }
    }
  }
  return state;
}

@Injectable()
export class AgentService {
  private logger = new Logger(AgentService.name);

  private trace: any[] = [];

  constructor(
    private prisma: PrismaService,
    private agentGraph: AgentGraph,
    private knowledgeBase: KnowledgeBaseService,
  ) {}

  getTrace() {
    return this.trace;
  }

  async chat(companyId: string, conversationId: string, message: string, locale?: string) {
    this.logger.log(`Processing message for conversation ${conversationId}`);
    this.trace = []; // Reset trace for new request

    const conversation = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    });

    if (!conversation) {
      conversationId = crypto.randomUUID();
      await this.prisma.conversation.create({
        data: {
          id: conversationId,
          companyId,
          title: message.slice(0, 100),
          status: 'active',
        },
      });
    }

    await this.prisma.message.create({
      data: {
        id: crypto.randomUUID(),
        conversationId,
        senderType: 'customer',
        content: message,
      },
    });

    // Human takeover: a dashboard agent has joined this thread (system
    // message with metadata.agentTakeover=true, cleared by resume-ai). The
    // AI stays silent except for one holding reply in the customer's language.
    const lang = detectLanguage(message, locale);
    const latestSystemFlag = [...(conversation?.messages || [])]
      .reverse()
      .find((m: any) => m.senderType === 'system' && typeof (m.metadata as any)?.agentTakeover === 'boolean');
    const takeoverActive = (latestSystemFlag?.metadata as any)?.agentTakeover === true;
    if (takeoverActive) {
      const response = takeoverHoldingReply(lang);
      await this.prisma.message.create({
        data: {
          id: crypto.randomUUID(),
          conversationId,
          senderType: 'agent',
          senderId: 'ai-agent',
          content: response,
        },
      });
      return { conversationId, response, action: 'human_takeover', actionSummary: 'Human agent has taken over; AI paused', executed: [], trace: this.trace, metadata: null, retrievalMode: 'human-takeover', sources: [] };
    }

    // Fast path: prior-auth style evaluation prompts go straight to a single
    // cited RAG call (temp 0) instead of the generic support graph. This skips
    // a full LLM router round-trip (~20-30s) and guarantees citation-shaped
    // output instead of conversational chatter.
    if (/evaluate\b.*\bcriteria/i.test(message)) {
      const { response, mode, sources } = await this.evaluateWithCitations(companyId, message, LANGUAGE_NAMES[lang]);
      await this.prisma.message.create({
        data: {
          id: crypto.randomUUID(),
          conversationId,
          senderType: 'agent',
          senderId: 'ai-agent',
          content: response,
          metadata: sourcesMetadata(sources),
        },
      });
      return { conversationId, response, action: null, actionSummary: '', executed: [], trace: this.trace, metadata: null, retrievalMode: mode, sources };
    }

    const history = (conversation?.messages || [])
      .filter((m) => m.senderType !== 'system')
      .map((m) => ({
        role: m.senderType === 'customer' ? 'human' : 'ai',
        content: m.content,
      }));

    // Multilingual replies: one system instruction (folded into the respond
    // prompt by the graph) pins the reply language to the customer's.
    const graphMessages = [
      ...history,
      { role: 'system', content: `Reply only in ${LANGUAGE_NAMES[lang]} (${lang}), whatever language the knowledge base context is in.` },
      { role: 'human', content: message },
    ];

    // Use stream to get intermediate steps
    const updates: Record<string, any>[] = [];
    try {
      const stream = await this.agentGraph.getCompiledGraph().stream({
        messages: graphMessages,
        companyId,
        conversationId,
        pendingAction: null,
        pendingActionData: null,
        response: '',
      });

      for await (const update of stream) {
        this.trace.push(update);
        updates.push(update);
      }
    } catch (streamError) {
      this.logger.error(`Stream error: ${streamError}`);
      // Fallback to invoke
      const result = await this.agentGraph.invoke({
        messages: graphMessages,
        companyId,
        conversationId,
      });
      return {
        conversationId,
        response: result.response,
        action: result.pendingAction || null,
        actionSummary: result.actionSummary || '',
        executed: Array.isArray(result.executed) ? result.executed : [],
        trace: this.trace,
        metadata: result.responseMetadata ?? null,
        retrievalMode: result.retrievalMode ?? 'unknown',
        sources: Array.isArray(result.sources) ? (result.sources as KbSource[]) : [],
      };
    }

    const state = accumulateGraphState(updates);
    const sources: KbSource[] = Array.isArray(state.sources) ? state.sources : [];

    await this.prisma.message.create({
      data: {
        id: crypto.randomUUID(),
        conversationId,
        senderType: 'agent',
        senderId: 'ai-agent',
        content: state.response,
        // Stored on the message so history/mobile can show what grounded the
        // answer, not just the answer text.
        metadata: sourcesMetadata(sources),
      },
    });

    return {
      conversationId,
      response: state.response,
      action: state.pendingAction ?? null,
      actionSummary: state.actionSummary || '',
      executed: Array.isArray(state.executed) ? state.executed : [],
      trace: this.trace,
      metadata: state.responseMetadata ?? null,
      retrievalMode: state.retrievalMode || 'unknown',
      sources,
    };
  }

  /**
   * Single-call cited evaluation over the company knowledge base.
   * Throws NO_CRITERIA when nothing relevant is stored (honest failure),
   * or LLM_UNAVAILABLE when all providers fail — never a fake answer.
   */
  private async evaluateWithCitations(
    companyId: string,
    request: string,
    languageName = 'English',
  ): Promise<{ response: string; mode: string; sources: KbSource[] }> {
    const { results: chunks, mode } = await this.knowledgeBase.searchChunks(companyId, request);
    this.logger.log(`Evaluation retrieval mode: ${mode}`);
    if (!chunks.length) {
      throw new Error('NO_CRITERIA');
    }
    const sources = await this.knowledgeBase.describeSources(companyId, chunks);
    const prompt = `You are a prior-authorization clinical review assistant working with SAMPLE evaluation data (not medical advice).
Use ONLY the criteria below. Cite every rule you apply as [Criterion X-N] with its page/section.
If the request lacks information a criterion needs, state exactly what is missing and route to the exception queue / human review. Never invent criteria.

CRITERIA:
${chunks.map((c) => c.text).join('\n\n')}

REQUEST:
${request}

Reply only in ${languageName}. Respond in exactly this shape:
1) Recommendation: APPROVE / NEEDS MORE INFO / FLAG FOR HUMAN REVIEW (one line)
2) Criteria applied: each with [Criterion X-N] + page/section
3) Missing: list, or "None"`;
    const response = await this.agentGraph.invokeLlm(
      [
        { role: 'system', content: 'You evaluate prior-authorization requests against supplied sample criteria, with citations.' },
        { role: 'user', content: prompt },
      ],
      { maxTokens: 1024, temperature: 0 },
    );
    return { response, mode, sources };
  }
}
