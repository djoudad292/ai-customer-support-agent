import { AgentService } from './agent.service';
import { detectLanguage } from '../common/language';

function makeService(messages: any[]) {
  const created: any[] = [];
  let captured: any = null;
  const prisma: any = {
    conversation: {
      findUnique: async () => ({ id: 'c1', companyId: 'demo', messages }),
    },
    message: {
      create: async ({ data }: any) => {
        created.push(data);
        return data;
      },
    },
  };
  const kb: any = {
    searchChunks: async () => ({ results: [], mode: 'keyword-degraded' }),
    describeSources: async () => [],
  };
  const graph: any = {
    getCompiledGraph: () => ({
      stream: async (input: any) => {
        captured = input;
        return (async function* () {
          yield { respondNode: { response: 'OK reply', pendingAction: null, executed: [], sources: [] } };
        })();
      },
    }),
    invoke: async () => ({ response: 'fallback' }),
  };
  const svc = new AgentService(prisma, graph, kb);
  return { svc, created, getCaptured: () => captured };
}

describe('human takeover + multilingual', () => {
  it('pauses the AI with a localized holding reply while a human agent has the thread', async () => {
    const { svc, created, getCaptured } = makeService([
      { senderType: 'system', content: 'joined', metadata: { agentTakeover: true } },
    ]);
    const res: any = await svc.chat('demo', 'c1', 'Je veux un remboursement');
    expect(res.action).toBe('human_takeover');
    expect(res.response).toContain('agent humain');
    expect(getCaptured()).toBeNull();
    expect(created.some((m) => m.senderId === 'ai-agent')).toBe(true);
  });

  it('resumes AI replies after the takeover flag is cleared', async () => {
    const { svc, getCaptured } = makeService([
      { senderType: 'system', content: 'joined', metadata: { agentTakeover: true } },
      { senderType: 'system', content: 'back', metadata: { agentTakeover: false, resumed: true } },
    ]);
    const res: any = await svc.chat('demo', 'c1', 'hello there');
    expect(res.response).toBe('OK reply');
    expect(getCaptured()).not.toBeNull();
  });

  it('pins the reply language from the customer message', async () => {
    const { svc, getCaptured } = makeService([]);
    await svc.chat('demo', 'c1', 'Bonjour, quels sont vos horaires ?', 'en-US');
    const sys = getCaptured().messages.find((m: any) => m.role === 'system');
    expect(sys.content).toContain('French');
  });

  it('detects Arabic/Spanish/French from script and keywords', () => {
    expect(detectLanguage('مرحبا، كيف يمكنني المساعدة؟')).toBe('ar');
    expect(detectLanguage('Hola, quiero un reembolso por favor')).toBe('es');
    expect(detectLanguage('Bonjour, je voudrais un remboursement')).toBe('fr');
    expect(detectLanguage('hello there', 'es-ES')).toBe('es');
    expect(detectLanguage('hello there')).toBe('en');
  });
});
