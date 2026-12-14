import { ConversationsService } from './conversations.service';

function makeService(initialMessagesDesc: any[] = []) {
  const created: any[] = [];
  const broadcasts: any[] = [];
  const updates: any[] = [];
  let messages = [...initialMessagesDesc];
  const prisma: any = {
    conversation: {
      findFirst: async () => ({ id: 'c1', companyId: 'co1', messages }),
      update: async ({ data }: any) => {
        updates.push(data);
        return { id: 'c1', ...data };
      },
    },
    message: {
      create: async ({ data }: any) => {
        created.push(data);
        messages = [data, ...messages];
        return data;
      },
    },
  };
  const gateway: any = {
    broadcastConversation: (_co: string, id: string, payload: any) => broadcasts.push({ id, payload }),
  };
  const svc = new ConversationsService(prisma, gateway);
  return { svc, created, broadcasts, updates };
}

describe('conversations human takeover', () => {
  it('takeover posts a system notice, sets agent_active and broadcasts', async () => {
    const { svc, created, broadcasts, updates } = makeService([]);
    const res: any = await svc.takeover('co1', 'c1', 'Sara Agent');
    expect(res.status).toBe('agent_active');
    expect(created[0].senderType).toBe('system');
    expect(created[0].metadata.agentTakeover).toBe(true);
    expect(updates[0].handledBy).toBe('Sara Agent');
    expect(broadcasts[0].payload.senderType).toBe('system');
  });

  it('agent message implicitly takes over when the AI still owns the thread', async () => {
    const { svc, created } = makeService([
      { senderType: 'system', content: 'back', metadata: { agentTakeover: false, resumed: true } },
    ]);
    await svc.sendAgentMessage('co1', 'c1', 'Hi, I am Sara from support', 'Sara Agent');
    expect(created[0].senderType).toBe('system');
    expect(created[0].metadata.agentTakeover).toBe(true);
    expect(created[1].senderType).toBe('agent');
    expect(created[1].senderId).toBe('human-agent');
    expect(created[1].content).toContain('Sara');
  });

  it('resume-ai clears the takeover flag and reactivates the conversation', async () => {
    const { svc, created, updates } = makeService([
      { senderType: 'system', content: 'joined', metadata: { agentTakeover: true } },
    ]);
    const res: any = await svc.resumeAi('co1', 'c1');
    expect(res.status).toBe('active');
    expect(created[0].metadata.agentTakeover).toBe(false);
    expect(updates[0].handledBy).toBeNull();
  });
});
