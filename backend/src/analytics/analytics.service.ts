import { Injectable } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';

@Injectable()
export class AnalyticsService {
  constructor(private prisma: PrismaService) {}

  async getDashboard(companyId: string) {
    const [
      totalConversations,
      activeConversations,
      totalLeads,
      newLeads,
      totalAppointments,
      pendingAppointments,
      totalDocuments,
    ] = await Promise.all([
      this.prisma.conversation.count({ where: { companyId } }),
      this.prisma.conversation.count({ where: { companyId, status: 'active' } }),
      this.prisma.lead.count({ where: { companyId } }),
      this.prisma.lead.count({ where: { companyId, status: 'new' } }),
      this.prisma.appointment.count({ where: { companyId } }),
      this.prisma.appointment.count({ where: { companyId, status: 'requested' } }),
      this.prisma.document.count({ where: { companyId } }),
    ]);

    // CSAT + transcript counts live in lazy ops tables (created by the widget
    // service); missing tables on a fresh deploy read as zero, not an error.
    let totalFeedback = 0;
    let positiveFeedback = 0;
    let transcriptsSent = 0;
    let transcriptsQueued = 0;
    try {
      const fb = await this.prisma.$queryRaw<{ total: number; positive: number }[]>`
        SELECT count(*)::int AS total, count(*) FILTER (WHERE rating = 'up')::int AS positive
        FROM chat_feedback WHERE company_id = ${companyId}`;
      totalFeedback = fb[0]?.total ?? 0;
      positiveFeedback = fb[0]?.positive ?? 0;
      const tr = await this.prisma.$queryRaw<{ sent: number; queued: number }[]>`
        SELECT count(*) FILTER (WHERE status = 'sent')::int AS sent,
               count(*) FILTER (WHERE status = 'queued')::int AS queued
        FROM email_transcripts WHERE company_id = ${companyId}`;
      transcriptsSent = tr[0]?.sent ?? 0;
      transcriptsQueued = tr[0]?.queued ?? 0;
    } catch {
      // tables not created yet — zeros are the honest fresh-install state
    }

    return {
      totalConversations,
      activeConversations,
      totalLeads,
      newLeads,
      totalAppointments,
      pendingAppointments,
      totalDocuments,
      totalFeedback,
      positiveFeedback,
      csatScore: totalFeedback ? Math.round((positiveFeedback / totalFeedback) * 100) : null,
      transcriptsSent,
      transcriptsQueued,
    };
  }
}
