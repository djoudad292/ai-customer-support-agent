import { Controller, Get, Post, Param, Patch, Body, UseGuards, Req, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { ConversationsService } from './conversations.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

@ApiTags('Conversations')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
@Controller('conversations')
export class ConversationsController {
  constructor(private conversationsService: ConversationsService) {}

  @Get()
  @ApiOperation({ summary: 'List conversations' })
  async findAll(@Req() req: any, @Query('status') status?: string) {
    return this.conversationsService.findAll(req.user.companyId, { status });
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get conversation by ID' })
  async findOne(@Param('id') id: string, @Req() req: any) {
    return this.conversationsService.findOne(id, req.user.companyId);
  }

  @Patch(':id/status')
  @ApiOperation({ summary: 'Update conversation status' })
  async updateStatus(@Param('id') id: string, @Req() req: any, @Body() body: { status: string }) {
    return this.conversationsService.updateStatus(id, body.status, req.user.companyId);
  }

  @Post(':id/takeover')
  @ApiOperation({ summary: 'Human agent takes over the conversation (AI pauses)' })
  async takeover(@Param('id') id: string, @Req() req: any) {
    return this.conversationsService.takeover(req.user.companyId, id, req.user.name || req.user.email);
  }

  @Post(':id/resume-ai')
  @ApiOperation({ summary: 'Hand the conversation back to the AI' })
  async resumeAi(@Param('id') id: string, @Req() req: any) {
    return this.conversationsService.resumeAi(req.user.companyId, id);
  }

  @Post(':id/agent-message')
  @ApiOperation({ summary: 'Send a message as the human agent' })
  async agentMessage(@Param('id') id: string, @Req() req: any, @Body() body: { content: string }) {
    return this.conversationsService.sendAgentMessage(req.user.companyId, id, body?.content || '', req.user.name || req.user.email);
  }
}
