import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ChatOpenAI } from '@langchain/openai';
import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import { StateGraph, Annotation, START, END } from '@langchain/langgraph';
import { PrismaService } from '../common/prisma.service';
import { KnowledgeBaseService, KbSource } from '../knowledge-base/knowledge-base.service';

const OR_KEY = process.env.OPENROUTER_API_KEY || '';

export interface ExecutedAction {
  type: 'ticket' | 'appointment' | 'lead' | 'order' | 'escalate';
  ok: boolean;
  id?: string;
  detail: string;
}

export const AgentState = Annotation.Root({
  messages: Annotation<{ role: string; content: string }[]>({
    reducer: (current, update) => [...current, ...update],
    default: () => [],
  }),
  companyId: Annotation<string>(),
  conversationId: Annotation<string>(),
  customerInfo: Annotation<{ name?: string; email?: string; phone?: string }>({
    reducer: (current, update) => ({ ...current, ...update }),
    default: () => ({}),
  }),
  pendingAction: Annotation<string | null>({
    reducer: (current, update) => update ?? current,
    default: () => null,
  }),
  pendingActionData: Annotation<Record<string, any> | null>({
    reducer: (current, update) => update ?? current,
    default: () => null,
  }),
  actionSummary: Annotation<string>({
    reducer: (current, update) => update || current,
    default: () => '',
  }),
  executed: Annotation<ExecutedAction[]>({
    reducer: (current, update) => [...current, ...(update ?? [])],
    default: () => [],
  }),
  sentiment: Annotation<string>({
    reducer: (current, update) => update || current,
    default: () => 'neutral',
  }),
  retrievalMode: Annotation<string>({
    reducer: (current, update) => update || current,
    default: () => 'unknown',
  }),
  /** Citations for the current answer; a fresh non-empty retrieval replaces. */
  sources: Annotation<KbSource[]>({
    reducer: (current, update) => (update && update.length ? update : current),
    default: () => [],
  }),
  response: Annotation<string>(),
  responseMetadata: Annotation<Record<string, any> | null>({
    reducer: (current, update) => update ?? current,
    default: () => null,
  }),
});

@Injectable()
export class AgentGraph {
  private logger = new Logger(AgentGraph.name);
  private graph: any;

  constructor(
    private config: ConfigService,
    private prisma: PrismaService,
    private knowledgeBase: KnowledgeBaseService,
  ) {
    this.buildGraph();
  }

  getCompiledGraph() {
    return this.graph;
  }

  /**
   * Invoke an LLM with provider failover. OpenRouter (primary) has been
   * observed returning transient 401s that made every chat input fall back
   * to a fake greeting — hence failover to Gemini, then a loud typed error.
   * NEVER return canned user-facing copy from here: callers decide how to
   * surface LLM_UNAVAILABLE so the UI can retry honestly.
   */
  private lastHumanMessage(state: typeof AgentState.State): { role: string; content: string } | undefined {
    const messages = state.messages || [];
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i] as any;
      if (m?.role === 'human' || m?._getType?.() === 'human' || m?.type === 'human') {
        return m;
      }
    }
    return messages.length > 0 ? messages[messages.length - 1] : undefined;
  }

  private withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
    return Promise.race([
      p,
      new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${label}_TIMEOUT_${ms}ms`)), ms)),
    ]);
  }

  async invokeLlm(
    messages: { role: string; content: string }[],
    opts: { maxTokens: number; temperature: number },
  ): Promise<string> {
    const modelName = this.config.get<string>('LLM_MODEL', 'meta-llama/llama-3.1-8b-instruct');
    let primaryErr: unknown = new Error('skipped (no key)');
    if (!OR_KEY) this.logger.warn('OPENROUTER_API_KEY missing — primary provider skipped');
    if (OR_KEY) try {
      const primary = new ChatOpenAI({
        apiKey: OR_KEY,
        modelName,
        maxTokens: opts.maxTokens,
        temperature: opts.temperature,
        configuration: { baseURL: 'https://openrouter.ai/api/v1' },
      });
      const result = await this.withTimeout(primary.invoke(messages as any), 25000, 'openrouter');
      return result.content.toString();
    } catch (e) {
      primaryErr = e;
      this.logger.warn(`Primary LLM (${modelName}) failed, failing over to Gemini: ${e}`);
    }
    // Free-tier retry: paid OpenRouter slugs return 402 when the account is
    // out of credits (the /diag probe still passes with max_tokens=16,
    // masking this). openrouter/free needs no credits and keeps the demo
    // alive until the account is topped up.
    if (OR_KEY && !modelName.endsWith(':free') && modelName !== 'openrouter/free') {
      try {
        const free = new ChatOpenAI({
          apiKey: OR_KEY,
          modelName: 'openrouter/free',
          maxTokens: Math.min(opts.maxTokens, 512),
          temperature: opts.temperature,
          configuration: { baseURL: 'https://openrouter.ai/api/v1' },
        });
        const freeResult = await this.withTimeout(free.invoke(messages as any), 25000, 'openrouter-free');
        return freeResult.content.toString();
      } catch (e) {
        primaryErr = e;
        this.logger.warn(`OpenRouter free retry failed: ${e}`);
      }
    }
    // Groq free tier: generous daily quota, no credits needed. Key pool
    // (GROQ_API_KEY, GROQ_API_KEY_2, ...) rotates per call like the Gemini
    // pool below, so one exhausted key does not kill the demo.
    const groqKeys = [
      process.env.GROQ_API_KEY,
      ...(process.env.GROQ_API_KEY_2 ? process.env.GROQ_API_KEY_2.split(/[\s,]+/) : []),
    ].filter(Boolean) as string[];
    const groqModel = process.env.GROQ_MODEL || 'openai/gpt-oss-20b';
    for (const gkey of groqKeys) {
      try {
        const groq = new ChatOpenAI({
          apiKey: gkey,
          modelName: groqModel,
          maxTokens: Math.min(opts.maxTokens, 1024),
          temperature: opts.temperature,
          configuration: { baseURL: 'https://api.groq.com/openai/v1' },
        });
        const groqResult = await this.withTimeout(groq.invoke(messages as any), 20000, 'groq');
        return groqResult.content.toString();
      } catch (e) {
        primaryErr = e;
        this.logger.warn(`Groq key ...${gkey.slice(-6)} model ${groqModel} failed: ${e}`);
      }
    }
    // Hugging Face router (OpenAI-compatible, provider failover built in):
    // free allowance, token pool rotates like the others. Placed before
    // Gemini because its keys have repeatedly leaked/died first.
    const hfKeys = [
      process.env.HF_TOKEN,
      ...(process.env.HF_TOKEN_2 ? process.env.HF_TOKEN_2.split(/[\s,]+/) : []),
    ].filter(Boolean) as string[];
    const hfModel = process.env.HF_MODEL || 'deepseek-ai/DeepSeek-V4.1-Flash';
    for (const hkey of hfKeys) {
      try {
        const hf = new ChatOpenAI({
          apiKey: hkey,
          modelName: hfModel,
          maxTokens: Math.min(opts.maxTokens, 512),
          temperature: opts.temperature,
          configuration: { baseURL: 'https://router.huggingface.co/v1' },
        });
        const hfResult = await this.withTimeout(hf.invoke(messages as any), 20000, 'hf');
        return hfResult.content.toString();
      } catch (e) {
        primaryErr = e;
        this.logger.warn(`HF key ...${hkey.slice(-6)} model ${hfModel} failed: ${e}`);
      }
    }
    // Additional free-tier OpenAI-compatible providers, each with its own
    // rotating key pool. Env-gated: no keys configured = provider skipped.
    // Order: Cerebras (fast, generous free tier) -> GitHub Models (free
    // with a GitHub account) -> Mistral (free experiment plan) ->
    // Cloudflare Workers AI (10k neurons/day free allocation).
    const compatPool = (a?: string, b?: string): string[] =>
      [a, ...(b ? b.split(/[\s,]+/) : [])].filter(Boolean) as string[];
    const tryCompat = async (
      label: string,
      keys: string[],
      model: string,
      baseURL: string,
      cap: number,
      timeoutMs: number,
    ): Promise<string | null> => {
      for (const key of keys) {
        try {
          const client = new ChatOpenAI({
            apiKey: key,
            modelName: model,
            maxTokens: Math.min(opts.maxTokens, cap),
            temperature: opts.temperature,
            configuration: { baseURL },
          });
          const r = await this.withTimeout(client.invoke(messages as any), timeoutMs, label);
          return r.content.toString();
        } catch (e) {
          primaryErr = e;
          this.logger.warn(`${label} key ...${key.slice(-6)} model ${model} failed: ${e}`);
        }
      }
      return null;
    };
    const extraProviders: Array<[string, string[], string, string, number, number]> = [
      ['cerebras', compatPool(process.env.CEREBRAS_API_KEY, process.env.CEREBRAS_API_KEY_2), process.env.CEREBRAS_MODEL || 'llama-3.3-70b', 'https://api.cerebras.ai/v1', 1024, 20000],
      ['github-models', compatPool(process.env.GITHUB_TOKEN, process.env.GITHUB_TOKEN_2), process.env.GITHUB_MODEL || 'gpt-4o-mini', 'https://models.github.ai/inference', 512, 20000],
      ['mistral', compatPool(process.env.MISTRAL_API_KEY, process.env.MISTRAL_API_KEY_2), process.env.MISTRAL_MODEL || 'mistral-small-latest', 'https://api.mistral.ai/v1', 512, 20000],
      ['sambanova', compatPool(process.env.SAMBANOVA_API_KEY, process.env.SAMBANOVA_API_KEY_2), process.env.SAMBANOVA_MODEL || 'GLM-5.3', 'https://api.sambanova.ai/v1', 512, 20000],
      ['nvidia', compatPool(process.env.NVIDIA_API_KEY, process.env.NVIDIA_API_KEY_2), process.env.NVIDIA_MODEL || 'meta/llama-3.1-8b-instruct', 'https://integrate.api.nvidia.com/v1', 512, 20000],
      ['siliconflow', compatPool(process.env.SILICONFLOW_API_KEY, process.env.SILICONFLOW_API_KEY_2), process.env.SILICONFLOW_MODEL || 'Qwen/Qwen2.5-7B-Instruct', 'https://api.siliconflow.com/v1', 512, 20000],
      ['zhipu', compatPool(process.env.ZHIPU_API_KEY, process.env.ZHIPU_API_KEY_2), process.env.ZHIPU_MODEL || 'glm-4.7-flash', 'https://api.z.ai/api/paas/v4', 512, 20000],
      ['cohere', compatPool(process.env.COHERE_API_KEY, process.env.COHERE_API_KEY_2), process.env.COHERE_MODEL || 'command-a-03-2025', 'https://api.cohere.ai/compatibility/v1', 512, 20000],
    ];
    if (process.env.CF_ACCOUNT_ID) {
      extraProviders.push(['cloudflare', compatPool(process.env.CF_API_TOKEN, process.env.CF_API_TOKEN_2), process.env.CF_MODEL || '@cf/openai/gpt-oss-20b', `https://api.cloudflare.com/client/v4/accounts/${process.env.CF_ACCOUNT_ID}/ai/v1`, 512, 20000]);
    }
    for (const [label, keys, model, baseURL, cap, tms] of extraProviders) {
      if (!keys.length) continue;
      const out = await tryCompat(label, keys, model, baseURL, cap, tms);
      if (out) return out;
    }
    // Space/comma-separated pool: GOOGLE_API_KEY, GOOGLE_API_KEY_2, ... —
    // rotates per call so one exhausted key no longer kills the demo.
    // Only gemini-2.5-flash is verified reachable from here: the other flash
    // aliases hung for the full 30s timeout, which burned the whole request
    // budget before any answer came back.
    const geminiModels = [
      ...(process.env.GEMINI_MODEL ? [process.env.GEMINI_MODEL] : []),
      'gemini-3.5-flash-lite',
      'gemini-2.5-flash',
    ].filter((m, i, a) => a.indexOf(m) === i);
    const geminiKeys = [
      process.env.GOOGLE_API_KEY,
      ...(process.env.GOOGLE_API_KEY_2 ? process.env.GOOGLE_API_KEY_2.split(/[\s,]+/) : []),
    ].filter(Boolean) as string[];
    let fallbackErr: unknown = new Error('no Gemini keys configured');
    for (const gkey of geminiKeys) {
      for (const model of geminiModels) {
        try {
          const fallback = new ChatGoogleGenerativeAI({
            apiKey: gkey,
            model,
            maxOutputTokens: opts.maxTokens,
            temperature: opts.temperature,
          });
          const result = await this.withTimeout(fallback.invoke(messages as any), 30000, 'gemini');
          return result.content.toString();
        } catch (e) {
          fallbackErr = e;
          this.logger.warn(`Gemini key ...${gkey.slice(-6)} model ${model} failed: ${e}`);
        }
      }
    }
    this.logger.error(`All LLM providers failed: ${fallbackErr}`);
    const short = (e: unknown) => String(e).slice(0, 160).replace(/\s+/g, ' ');
    throw new Error(`LLM_UNAVAILABLE primary=[${short(primaryErr)}] fallback=[${short(fallbackErr)}]`);
  }

  private buildGraph() {
    const finalGraph = new StateGraph(AgentState)
      .addNode('understand', this.understandNode.bind(this))
      .addNode('retrieveKnowledge', this.retrieveKnowledgeNode.bind(this))
      .addNode('decideAction', this.decideActionNode.bind(this))
      .addNode('captureLead', this.captureLeadNode.bind(this))
      .addNode('bookAppointment', this.bookAppointmentNode.bind(this))
      .addNode('createTicket', this.createTicketNode.bind(this))
      .addNode('lookupOrder', this.lookupOrderNode.bind(this))
      .addNode('escalateToHuman', this.escalateNode.bind(this))
      .addNode('respond', this.respondNode.bind(this))
      .addEdge(START, 'understand')
      .addEdge('understand', 'retrieveKnowledge')
      .addEdge('retrieveKnowledge', 'decideAction')
      .addConditionalEdges('decideAction', (state) => {
        if (state.pendingAction === 'capture_lead') return 'captureLead';
        if (state.pendingAction === 'book_appointment') return 'bookAppointment';
        if (state.pendingAction === 'create_ticket') return 'createTicket';
        if (state.pendingAction === 'lookup_order') return 'lookupOrder';
        if (state.pendingAction === 'escalate') return 'escalateToHuman';
        return 'respond';
      })
      .addEdge('captureLead', 'respond')
      .addEdge('bookAppointment', 'respond')
      .addEdge('createTicket', 'respond')
      .addEdge('lookupOrder', 'respond')
      .addEdge('escalateToHuman', 'respond')
      .addEdge('respond', END);

    this.graph = finalGraph.compile();
    this.logger.log('LangGraph agent compiled with tools: lead, appointment, ticket, order, escalate');
  }

  private async understandNode(state: typeof AgentState.State) {
    const lastMessage = state.messages[state.messages.length - 1];
    if (!lastMessage) return { messages: [] };

    const content = lastMessage.content.toLowerCase().trim();

    let sentiment = state.sentiment;
    if (/\b(angry|furious|hate|terrible|awful|worst|unacceptable|ridiculous|disgusting)\b/.test(content)) {
      sentiment = 'negative';
    } else if (/\b(happy|great|awesome|love|excellent|amazing|wonderful|fantastic|thanks|thank you)\b/.test(content)) {
      sentiment = 'positive';
    } else if (/\b(hi|hello|hey|good morning|good afternoon|good evening|what's up)\b/.test(content)) {
      sentiment = 'greeting';
    } else if (/\b(bye|goodbye|see you|thanks bye|that's all|nothing else)\b/.test(content)) {
      sentiment = 'farewell';
    }

    return { sentiment };
  }

  private async retrieveKnowledgeNode(state: typeof AgentState.State) {
    const lastMessage = state.messages[state.messages.length - 1];
    const query = typeof lastMessage?.content === 'string' ? lastMessage.content : '';
    if (!query) return { messages: [] };

    try {
      const { results, mode } = await this.knowledgeBase.searchChunks(state.companyId, query);
      if (results.length > 0) {
        const context = results.map((r) => r.text).join('\n\n');
        return {
          // Surfaced in the chat payload so a keyword-degraded answer is
          // visible instead of silently posing as semantic retrieval.
          retrievalMode: mode,
          // Same hits, resolved to titles/locators, so the UI can show which
          // document and criterion the answer was grounded in.
          sources: await this.knowledgeBase.describeSources(state.companyId, results),
          messages: [{ role: 'system', content: `Knowledge base context (answer from this when relevant):\n${context}` }],
        };
      }
      return { retrievalMode: mode };
    } catch (error) {
      this.logger.warn(`Knowledge retrieval failed: ${error}`);
    }

    return {};
  }

  private async decideActionNode(state: typeof AgentState.State) {
    const lastMessage = this.lastHumanMessage(state);
    if (!lastMessage) return { pendingAction: null };

    const conversationHistory = state.messages
      .filter((m) => m.role !== 'system')
      .slice(-10)
      .map((m) => `${m.role}: ${m.content}`)
      .join('\n');

    const customerContext = state.customerInfo?.name ? `Customer name: ${state.customerInfo.name}` : '';

    const systemPrompt = `You are an AI support agent router. Analyze the customer message and decide the action.

Available actions (respond with EXACTLY the action identifier):
- none: Simple question, greeting, small talk, thank you, or farewell
- capture_lead: Customer wants to be contacted, shares email/phone, or shows interest in products/services
- book_appointment: Customer wants to schedule a meeting, appointment, consultation, or call
- create_ticket: Customer has a problem, bug, complaint, issue, or damage report
- lookup_order: Customer asks about order status, delivery, tracking, or shipment
- escalate: Customer is very angry, threatening, or the issue requires human intervention

${customerContext}
Conversation history:
${conversationHistory}

Customer: ${lastMessage.content}

Reply with ONLY the action identifier (none, capture_lead, book_appointment, create_ticket, lookup_order, escalate):`;

    // Deterministic overrides for explicit requests: free-tier classifiers
    // intermittently miss these (verified live: refund created a ticket
    // 1/3 runs, escalate executed 1/3 runs). Explicit phrases always win.
    if (/\brefund\b/i.test(lastMessage.content)) {
      return {
        pendingAction: 'create_ticket',
        pendingActionData: {
          subject: lastMessage.content.slice(0, 200),
          priority: 'medium',
          category: 'billing',
        },
      };
    }
    if (/\b(escalate|human agent|real person|talk to (a |an )?human|connect me to.*human)/i.test(lastMessage.content)) {
      return { pendingAction: 'escalate', pendingActionData: {} };
    }
    // Urgent account/outage reports: the reply text promised escalation
    // but nothing executed. Route them to the human queue for real.
    if (/\b(urgent|emergency|critical|outage)\b/i.test(lastMessage.content) || /(locked out|cannot log in|can't log in|can not log in|account.{0,20}\bdown\b)/i.test(lastMessage.content)) {
      return { pendingAction: 'escalate', pendingActionData: {} };
    }
    // Booking / lead / lookup: same classifier flakiness hit these too
    // (a "book me a call on Friday" turn returned an empty action).
    // Callback requests without booking words are leads, not appointments
    // ("please call me back about pricing" booked a meeting live).
    if (/\b(call me back|please contact|reach out|get back to me|contact me)\b/i.test(lastMessage.content)) {
      return { pendingAction: 'capture_lead', pendingActionData: {} };
    }
    if (/\b(book|schedule|appointment|meeting|consultation|callback)\b/i.test(lastMessage.content) || /\bcall (me|on|for)\b/i.test(lastMessage.content)) {
      return { pendingAction: 'book_appointment', pendingActionData: { preferredTime: lastMessage.content.slice(0, 200) } };
    }
    const leadEmail = lastMessage.content.match(/[\w.+-]+@[\w-]+\.[\w.-]+/);
    if (leadEmail && /(my name is|i'm|i am|quote|contact|reach|interested|phone|call me)/i.test(lastMessage.content)) {
      return { pendingAction: 'capture_lead', pendingActionData: {} };
    }
    const orderNumber = lastMessage.content.match(/(?:order|#)\s*(\w[\w-]*)/i);
    if (orderNumber && /\b(where|track|status|delivery|arrive|shipping)\b/i.test(lastMessage.content)) {
      return { pendingAction: 'lookup_order', pendingActionData: { orderNumber: orderNumber[1] } };
    }

    try {
      const content = await this.invokeLlm([{ role: 'user', content: systemPrompt }], {
        maxTokens: 256,
        temperature: 0,
      });

      const action = content.trim().toLowerCase().replace(/[^a-z_]/g, '');
      const validActions = ['capture_lead', 'book_appointment', 'create_ticket', 'lookup_order', 'escalate'];

      if (validActions.includes(action)) {
        const actionData: Record<string, any> = {};

        if (action === 'lookup_order') {
          const orderMatch = lastMessage.content.match(/(?:order|#)\s*(\w[\w-]*)/i);
          if (orderMatch) actionData.orderNumber = orderMatch[1];
        }

        if (action === 'create_ticket') {
          actionData.subject = lastMessage.content.slice(0, 200);
          const urgentWords = ['urgent', 'asap', 'emergency', 'broken', 'critical', 'crashed', 'down', 'outage', 'security', 'data loss'];
          actionData.priority = urgentWords.some((w) => lastMessage.content.toLowerCase().includes(w)) ? 'high' : 'medium';
          actionData.category = this.detectCategory(lastMessage.content);
        }

        if (action === 'book_appointment') {
          actionData.preferredTime = lastMessage.content.slice(0, 200);
        }

        return { pendingAction: action, pendingActionData: actionData };
      }

      return { pendingAction: null };
    } catch (error) {
      this.logger.error(`Decide action failed: ${error}`);
      const content = lastMessage.content.toLowerCase();
      const actionData: Record<string, any> = {};

      if (content.match(/\b(order|#)\s*\w/)) {
        const orderMatch = content.match(/(?:order|#)\s*(\w[\w-]*)/i);
        if (orderMatch) actionData.orderNumber = orderMatch[1];
        return { pendingAction: 'lookup_order', pendingActionData: actionData };
      }
      if (content.match(/\b(ticket|issue|problem|broken|complaint|bug|crash|error|not working|damaged)\b/)) {
        actionData.subject = lastMessage.content.slice(0, 200);
        const urgentWords = ['urgent', 'asap', 'emergency', 'broken', 'critical', 'crashed', 'down'];
        actionData.priority = urgentWords.some((w) => content.includes(w)) ? 'high' : 'medium';
        actionData.category = this.detectCategory(lastMessage.content);
        return { pendingAction: 'create_ticket', pendingActionData: actionData };
      }
      if (content.match(/\b(email|contact|call me|reach out|phone|get back)\b/)) {
        return { pendingAction: 'capture_lead', pendingActionData: actionData };
      }
      if (content.match(/\b(appointment|meeting|schedule|book|consultation|call)\b/)) {
        return { pendingAction: 'book_appointment', pendingActionData: actionData };
      }
      if (content.match(/\b(angry|furious|hate|terrible|awful|worst|unacceptable|ridiculous)\b/)) {
        return { pendingAction: 'escalate', pendingActionData: actionData };
      }

      return { pendingAction: null };
    }
  }

  private detectCategory(content: string): string {
    const lower = content.toLowerCase();
    if (lower.match(/\b(billing|payment|charge|refund|invoice|price|cost)\b/)) return 'billing';
    if (lower.match(/\b(delivery|shipping|tracking|package|arrived|late)\b/)) return 'shipping';
    if (lower.match(/\b(login|password|account|access|locked|sign in)\b/)) return 'account';
    if (lower.match(/\b(bug|crash|error|glitch|broken|not working|500|404)\b/)) return 'technical';
    if (lower.match(/\b(product|quality|defective|damage|return|exchange)\b/)) return 'product';
    return 'general';
  }

  private async captureLeadNode(state: typeof AgentState.State) {
    const lastMessage = this.lastHumanMessage(state);
    const content = lastMessage?.content || '';

    const emailMatch = content.match(/[\w.+-]+@[\w-]+\.[\w.-]+/);
    const phoneMatch = content.match(/(?:\+\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/);
    const namePatterns = content.match(/(?:my name is|i'm|i am)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)*)/i);

    const customerInfo: any = {};
    if (emailMatch) customerInfo.email = emailMatch[0];
    if (phoneMatch) customerInfo.phone = phoneMatch[0];
    if (namePatterns) customerInfo.name = namePatterns[1];

    const info = { ...state.customerInfo, ...customerInfo };

    const capturedParts: string[] = [];
    if (info.name) capturedParts.push(`Name: ${info.name}`);
    if (info.email) capturedParts.push(`Email: ${info.email}`);
    if (info.phone) capturedParts.push(`Phone: ${info.phone}`);

    let leadId = '';
    let leadOk = false;
    try {
      const lead = await this.prisma.lead.create({
        data: {
          id: crypto.randomUUID(),
          companyId: state.companyId,
          conversationId: state.conversationId,
          name: info.name,
          email: info.email,
          phone: info.phone,
          message: content,
          source: 'chat',
          status: 'new',
        },
      });
      leadId = lead.id.slice(0, 8).toUpperCase();
      leadOk = true;
    } catch (error) {
      this.logger.error(`Failed to capture lead: ${error}`);
    }

    const detail = capturedParts.join(', ') || 'Contact request recorded';
    let summary: string;
    if (leadOk && leadId) {
      summary = capturedParts.length > 0
        ? `Lead captured (${leadId}): ${capturedParts.join(', ')}. A team member will reach out within 24 hours.`
        : `Lead captured (${leadId}): Contact request recorded. Our team will reach out soon.`;
    } else {
      summary = `Lead could not be saved — please try again.`;
    }

    const executed: ExecutedAction[] = [{ type: 'lead', ok: leadOk, id: leadId || undefined, detail }];

    return { customerInfo: info, actionSummary: summary, executed, messages: [] };
  }

  private async bookAppointmentNode(state: typeof AgentState.State) {
    const lastMessage = this.lastHumanMessage(state);
    const content = lastMessage?.content || '';

    // Weekday names ("book me a call on Friday morning") were not parsed:
    // the fallback booked tomorrow while the reply promised Friday.
    const WEEKDAYS: Record<string, number> = {
      sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
    };
    const weekdayMatch = content.toLowerCase().match(/\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);
    const hourForPartOfDay = /\bafternoon\b/i.test(content) ? 14 : /\bevening\b/i.test(content) ? 18 : 10;

    const datePatterns = content.match(/(\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}|\w+\s+\d{1,2}(?:st|nd|rd|th)?(?:\s*,?\s*\d{4})?)/i);
    let startTime = new Date();
    if (weekdayMatch) {
      const target = WEEKDAYS[weekdayMatch[1]];
      const delta = (target - startTime.getDay() + 7) % 7;
      startTime.setDate(startTime.getDate() + delta);
      startTime.setHours(hourForPartOfDay, 0, 0, 0);
      if (startTime.getTime() <= Date.now()) startTime.setDate(startTime.getDate() + 7);
    } else if (datePatterns) {
      const parsed = new Date(datePatterns[1]);
      if (!isNaN(parsed.getTime())) startTime = parsed;
    } else {
      startTime.setDate(startTime.getDate() + 1);
      startTime.setHours(hourForPartOfDay, 0, 0, 0);
    }

    const endTime = new Date(startTime);
    endTime.setHours(endTime.getHours() + 1);

    const options: Intl.DateTimeFormatOptions = {
      weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
      hour: '2-digit', minute: '2-digit',
    };
    const formattedDate = startTime.toLocaleDateString('en-US', options);
    const formattedEnd = endTime.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

    let apptId = '';
    let apptOk = false;
    try {
      const appt = await this.prisma.appointment.create({
        data: {
          id: crypto.randomUUID(),
          companyId: state.companyId,
          conversationId: state.conversationId,
          customerName: state.customerInfo?.name,
          customerEmail: state.customerInfo?.email,
          title: 'Customer Appointment',
          notes: content.slice(0, 500),
          startTime,
          endTime,
          status: 'requested',
        },
      });
      apptId = appt.id.slice(0, 8).toUpperCase();
      apptOk = true;
    } catch (error) {
      this.logger.error(`Failed to book appointment: ${error}`);
    }

    let summary: string;
    if (apptOk && apptId) {
      summary = `Appointment booked (${apptId}): ${formattedDate} to ${formattedEnd}. A calendar invite will be sent to ${state.customerInfo?.email || 'your email'}.`;
    } else {
      summary = `Appointment could not be booked — please try again.`;
    }

    const executed: ExecutedAction[] = [{ type: 'appointment', ok: apptOk, id: apptId || undefined, detail: formattedDate }];

    return { actionSummary: summary, executed, messages: [] };
  }

  private async createTicketNode(state: typeof AgentState.State) {
    const lastMessage = this.lastHumanMessage(state);
    const content = lastMessage?.content || '';
    const actionData = state.pendingActionData || {};

    const priorityLabel = actionData.priority === 'high' ? 'HIGH' : 'MEDIUM';
    const category = actionData.category || 'general';

    let ticketNumber = '';
    let ticketOk = false;
    try {
      const count = await this.prisma.ticket.count({ where: { companyId: state.companyId } });
      const ticket = await this.prisma.ticket.create({
        data: {
          id: crypto.randomUUID(),
          companyId: state.companyId,
          conversationId: state.conversationId,
          ticketNumber: `TKT-${String(count + 1).padStart(4, '0')}`,
          subject: actionData.subject || content.slice(0, 200),
          description: content,
          priority: actionData.priority || 'medium',
          status: 'open',
          customerName: state.customerInfo?.name,
          customerEmail: state.customerInfo?.email,
        },
      });
      ticketNumber = ticket.ticketNumber;
      ticketOk = true;
      this.logger.log(`Created ticket ${ticketNumber} for conversation ${state.conversationId}`);
    } catch (error) {
      this.logger.error(`Failed to create ticket: ${error}`);
    }

    const detail = `Priority ${priorityLabel} · ${category}`;
    let summary: string;
    if (ticketOk && ticketNumber) {
      summary = `Support ticket created: ${ticketNumber} | Priority: ${priorityLabel} | Category: ${category.charAt(0).toUpperCase() + category.slice(1)} | Status: Open`;
    } else {
      summary = `Support ticket could not be created — please try again.`;
    }

    const executed: ExecutedAction[] = [{ type: 'ticket', ok: ticketOk, id: ticketNumber || undefined, detail }];

    return { actionSummary: summary, executed, messages: [] };
  }

  private async lookupOrderNode(state: typeof AgentState.State) {
    const actionData = state.pendingActionData || {};
    const orderNumber = actionData.orderNumber;

    if (orderNumber) {
      try {
        const order = await this.prisma.order.findFirst({
          where: { companyId: state.companyId, orderNumber },
        });

        if (order) {
          const summary = `Order ${order.orderNumber}: Status: ${order.status} | Total: ${order.total} ${order.currency}${order.trackingNumber ? ` | Tracking: ${order.trackingNumber}` : ''}`;
          const executed: ExecutedAction[] = [{
            type: 'order',
            ok: true,
            id: order.orderNumber,
            detail: `Status: ${order.status} · Total: ${order.total} ${order.currency}${order.trackingNumber ? ` · Tracking: ${order.trackingNumber}` : ''}`,
          }];
          return {
            actionSummary: summary,
            executed,
            messages: [{
              role: 'system',
              content: `Order found. ${summary}. Craft a helpful response with this information.`,
            }],
          };
        } else {
          const executed: ExecutedAction[] = [{ type: 'order', ok: false, id: orderNumber, detail: 'Not found in demo orders' }];
          return {
            actionSummary: `Order #${orderNumber} not found in our system`,
            executed,
            messages: [{
              role: 'system',
              content: `Order ${orderNumber} was not found. Ask the customer to double-check the order number. Offer to help them find it using their email or phone.`,
            }],
          };
        }
      } catch (error) {
        this.logger.error(`Order lookup failed: ${error}`);
      }
    }

    const executed: ExecutedAction[] = [{ type: 'order', ok: false, detail: 'No order number provided' }];
    return {
      actionSummary: 'No order number provided',
      executed,
      messages: [{
        role: 'system',
        content: 'Could not find an order number in the message. Ask the customer for their order number. You can also offer to look it up using their email address.',
      }],
    };
  }

  private async escalateNode(state: typeof AgentState.State) {
    try {
      await this.prisma.conversation.update({
        where: { id: state.conversationId },
        data: {
          status: 'escalated',
          escalatedAt: new Date(),
        },
      });
      this.logger.log(`Conversation ${state.conversationId} escalated to human agent`);
    } catch (error) {
      this.logger.error(`Escalation failed: ${error}`);
    }

    const executed: ExecutedAction[] = [{ type: 'escalate', ok: true, id: state.conversationId.slice(0, 8), detail: 'Handed to human queue' }];

    return {
      actionSummary: 'Conversation escalated to human agent. Priority queue assigned.',
      executed,
      messages: [{
        role: 'system',
        content: 'The customer is upset. Acknowledge their frustration sincerely, apologize, and let them know a human specialist is being connected. Do NOT be robotic or dismissive.',
      }],
    };
  }

  private async respondNode(state: typeof AgentState.State) {
    const actionContext = state.actionSummary ? `\n\nACTION TAKEN: ${state.actionSummary}` : '';
    const customerName = state.customerInfo?.name ? ` (Customer name: ${state.customerInfo.name})` : '';
    const sentimentNote = state.sentiment === 'negative'
      ? '\nIMPORTANT: The customer is frustrated. Be extra empathetic, acknowledge their feelings, and reassure them.'
      : state.sentiment === 'positive'
      ? '\nThe customer is in a good mood. Match their energy and be warm.'
      : '';

    // Gemini (and strict OpenAI-compatible providers) require system messages
    // first — but retrieveKnowledge appends KB context AFTER the human message.
    // Fold KB context into the main system prompt and normalize human/ai roles.
    const recentHistory = state.messages.slice(-20);
    const kbContext = recentHistory
      .filter((m) => m.role === 'system')
      .map((m) => m.content)
      .join('\n\n');
    const conversationHistory = recentHistory
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: (m.role === 'ai' ? 'assistant' : 'user') as 'user' | 'assistant',
        content: m.content,
      }));

    const systemPrompt = {
      role: 'system' as const,
      content: `You are a warm, friendly, and professional AI customer support agent${customerName}. You are having a natural conversation.
${kbContext ? `\nKNOWLEDGE BASE CONTEXT (answer from this when relevant):\n${kbContext}` : ''}

RULES:
- Grounding: answer from the KNOWLEDGE BASE CONTEXT above when it is provided. If the customer asks about something not covered there (and it is not a greeting or small talk), politely say you don't have that information in your resources and offer what you CAN help with (orders, shipping, returns, tickets, bookings). Do not answer from general world knowledge.
- Be conversational, not robotic. Vary your greetings and closings.
- Keep responses concise (2-4 sentences max) unless explaining something complex.
- If an ACTION TAKEN is noted, weave it naturally into your response with a confirmation.
- End with a helpful follow-up question or offer when appropriate.
- Never say "as an AI" or "I'm an AI assistant" - just be helpful.
- Use the customer's name if you know it.
- Match the customer's energy: casual for casual, professional for formal.
${sentimentNote}${actionContext}

Examples of good responses:
- "Hi Sarah! I've just created ticket TKT-0001 for your laptop issue. Our tech team will reach out within 2 hours. In the meantime, have you tried restarting the device?"
- "I found your order! It's currently in transit with tracking number TRK-123. Expected delivery is this Thursday. Want me to send you the tracking link?"
- "I completely understand your frustration, and I'm sorry about this experience. I'm connecting you with a specialist right now who can resolve this for you."`,
    };

    try {
      const responseContent = await this.invokeLlm([systemPrompt, ...conversationHistory], {
        maxTokens: 1024,
        temperature: 0.7,
      });

      let metadata: Record<string, any> | null = null;
      if (state.pendingAction === 'create_ticket') {
        metadata = { type: 'confirmation', title: 'Ticket Created', options: [{ label: 'Check Status', value: 'check_status' }, { label: 'Close', value: 'done' }] };
      } else if (state.pendingAction === 'capture_lead') {
        metadata = { type: 'confirmation', title: 'Contact Saved', options: [{ label: 'Ask Something Else', value: 'help' }, { label: 'Done', value: 'done' }] };
      } else if (state.pendingAction === 'book_appointment') {
        metadata = { type: 'confirmation', title: 'Appointment Booked', options: [{ label: 'Reschedule', value: 'reschedule' }, { label: 'Cancel', value: 'cancel' }] };
      } else if (state.pendingAction === 'lookup_order') {
        metadata = { type: 'choice', options: [{ label: 'Track Package', value: 'track' }, { label: 'Request Return', value: 'return' }, { label: 'Done', value: 'done' }] };
      } else if (state.pendingAction === 'escalate') {
        metadata = { type: 'confirmation', title: 'Escalated', options: [] };
      } else {
        metadata = { type: 'quick_replies', options: [
          { label: 'Create Ticket', value: 'I need to create a ticket' },
          { label: 'Track Order', value: 'I want to check my order' },
          { label: 'Book Appointment', value: 'I want to book an appointment' },
          { label: 'Talk to Human', value: 'I want to talk to a human agent' }
        ]};
      }

      // Free-tier models intermittently return empty content (verified
      // live on a refund turn). Never ship an empty bubble: fall back to
      // the executed action summary, or a plain help sentence.
      const sourceExcerpt = state.sources?.[0]?.snippet?.trim()
        ? state.sources[0].snippet.trim().replace(/\s+/g, ' ').slice(0, 280)
        : '';
      const finalContent = responseContent?.trim()
        ? responseContent
        : state.actionSummary
          ? `${state.actionSummary}. Is there anything else I can help with?`
          : sourceExcerpt
            ? `${sourceExcerpt}${sourceExcerpt.length >= 280 ? '…' : ''} Is there anything else I can help with?`
            : 'Thanks for your message — I can help with orders, shipping, returns or opening a support ticket. What would you like to do?';

      // Free-tier models sometimes repeat the opening (observed verbatim
      // on a lead-capture turn). If the opening chunk recurs later, cut
      // the reply at the repetition instead of shipping it twice.
      let deduped = finalContent;
      const opening = finalContent.slice(0, 40);
      if (opening.length === 40) {
        const repeatAt = finalContent.indexOf(opening, 40);
        if (repeatAt > 0) deduped = finalContent.slice(0, repeatAt).trim();
      }

      return { response: deduped, responseMetadata: metadata };
    } catch (error) {
      // Fail loudly: a canned greeting here once posed as a "cited evaluation"
      // on the prior-auth demo and burned a live buyer conversation. The
      // gateway translates this into a typed error the UI retries honestly.
      this.logger.error(`Respond node failed: ${error}`);
      throw new Error('LLM_UNAVAILABLE');
    }
  }

  async invoke(input: {
    messages: { role: string; content: string }[];
    companyId: string;
    conversationId: string;
    customerInfo?: { name?: string; email?: string; phone?: string };
  }) {
    const result = await this.graph.invoke({
      messages: input.messages,
      companyId: input.companyId,
      conversationId: input.conversationId,
      customerInfo: input.customerInfo || {},
      pendingAction: null,
      pendingActionData: null,
      actionSummary: '',
      sentiment: 'neutral',
      retrievalMode: 'unknown',
      response: '',
      responseMetadata: null,
    });

    return {
      response: result.response,
      pendingAction: result.pendingAction,
      pendingActionData: result.pendingActionData,
      customerInfo: result.customerInfo,
      sources: Array.isArray(result.sources) ? result.sources : [],
      actionSummary: result.actionSummary,
      executed: result.executed ?? [],
      sentiment: result.sentiment,
      retrievalMode: result.retrievalMode ?? 'unknown',
      responseMetadata: result.responseMetadata,
    };
  }
}
