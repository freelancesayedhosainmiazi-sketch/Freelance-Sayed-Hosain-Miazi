import express from 'express';
import type {
  HistoryConversationRecord,
  HistoryLinkedTaskDetail,
  HistoryMessageRole,
  HistoryMessageStatus,
  HistoryMessageType,
  HistoryModule,
} from '../../src/lib/historyTypes.ts';
import type { AgentWorkforceDatabase } from '../agents/db.ts';
import { requireAuth, type AuthenticatedRequest } from '../auth.ts';
import type { WorkspaceStoreData, WorkspaceUser } from '../types.ts';
import type { HistoryDatabase } from './db.ts';

const VALID_MODULES = new Set<HistoryModule>([
  'ai_chat',
  'agent_mode',
  'coding_studio',
  'image_studio',
  'video_studio',
  'quotex_lab',
]);

export function canAccessConversation(
  conv: HistoryConversationRecord,
  user: WorkspaceUser
): boolean {
  if (conv.userId === user.id) return true;
  if (user.role === 'Super Admin' || user.role === 'Admin') return true;
  return false;
}

export function createHistoryRouter(deps: {
  historyDb: HistoryDatabase;
  agentDb: AgentWorkforceDatabase;
  getWorkspaceState: () => WorkspaceStoreData;
  syncLegacyConversationDelete?: (id: string) => void;
}): express.Router {
  const { historyDb, agentDb, getWorkspaceState, syncLegacyConversationDelete } = deps;
  const router = express.Router();

  router.use(requireAuth);

  // List paginated conversations with search, module filter, archive filter, and strict access control
  router.get('/conversations', (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const q = req.query.q ? String(req.query.q) : undefined;
    const rawModule = req.query.module ? String(req.query.module) : 'all';
    const moduleFilter: HistoryModule | 'all' =
      rawModule !== 'all' && VALID_MODULES.has(rawModule as HistoryModule)
        ? (rawModule as HistoryModule)
        : 'all';

    const archived = req.query.archived === 'true';
    const pinnedOnly = req.query.pinned === 'true';
    const scope = req.query.scope === 'team' ? 'team' : 'mine';

    if (scope === 'team' && user.role === 'Team Member') {
      res.status(403).json({ error: 'Only OSBD Admins can view team-wide history.' });
      return;
    }

    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 25)));
    const cursor = Math.max(0, Number(req.query.cursor || 0));

    const result = historyDb.listConversations({
      userId: user.id,
      includeAllUsers: scope === 'team',
      module: moduleFilter,
      archived,
      pinnedOnly,
      q,
      limit,
      offset: cursor,
    });

    const nextCursor = cursor + result.conversations.length < result.total
      ? cursor + result.conversations.length
      : null;

    res.json({
      conversations: result.conversations,
      total: result.total,
      nextCursor,
      hasMore: nextCursor !== null,
      countsByModule: result.countsByModule,
    });
  });

  // Create a new conversation record (when initializing or persisting explicitly)
  router.post('/conversations', (req: AuthenticatedRequest, res) => {
    const body = req.body as {
      id?: string;
      title?: string;
      firstPrompt?: string;
      module?: HistoryModule;
      projectId?: string | null;
      projectName?: string | null;
      model?: string | null;
      metadata?: Record<string, unknown>;
    };

    const mod: HistoryModule =
      body.module && VALID_MODULES.has(body.module) ? body.module : 'ai_chat';

    const conv = historyDb.createConversation({
      id: body.id,
      userId: req.user!.id,
      userName: req.user!.name,
      title: body.title,
      firstPromptForTitle: body.firstPrompt,
      module: mod,
      projectId: body.projectId || null,
      projectName: body.projectName || null,
      model: body.model || null,
      metadata: body.metadata || {},
    });

    res.status(201).json({ conversation: conv });
  });

  // Retrieve full conversation with paginated messages, attachments, and honest module context
  router.get('/conversations/:id', (req: AuthenticatedRequest, res) => {
    const conv = historyDb.getConversation(req.params.id);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    if (!canAccessConversation(conv, req.user!)) {
      res.status(403).json({ error: 'You do not have permission to access this conversation.' });
      return;
    }

    const msgLimit = Math.min(200, Math.max(1, Number(req.query.msgLimit || 60)));
    const beforeSeq = req.query.beforeSeq ? Number(req.query.beforeSeq) : null;

    const msgPage = historyDb.getMessages(conv.id, { limit: msgLimit, beforeSeq });
    const attachments = historyDb.listAttachmentsForConversation(conv.id);
    const taskReferences = historyDb.listTaskReferences(conv.id);

    const linkedTasks: HistoryLinkedTaskDetail[] = [];
    for (const ref of taskReferences) {
      if (ref.module === 'agent_mode') {
        const task = agentDb.getTask(ref.taskId);
        if (task) {
          const steps = agentDb.listTaskSteps(task.id);
          const toolExecutions = agentDb.listToolExecutions(task.id, 30);
          linkedTasks.push({
            task: {
              id: task.id,
              projectId: task.projectId,
              title: task.title,
              prompt: task.prompt,
              status: task.status,
              executionMode: task.executionMode,
              assignedAgentId: task.assignedAgentId,
              progressPct: task.progressPct,
              errorMessage: task.errorMessage,
              resultMarkdown: task.resultMarkdown,
              plan: task.plan,
              finalArtifacts: task.finalArtifacts,
              startedAt: task.startedAt,
              completedAt: task.completedAt,
              createdAt: task.createdAt,
              updatedAt: task.updatedAt,
            },
            steps: steps.map((s) => ({
              id: s.id,
              stepOrder: s.stepOrder,
              title: s.title,
              description: s.description,
              assignedAgentId: s.assignedAgentId,
              toolName: s.toolName,
              status: s.status,
              errorMessage: s.errorMessage,
              startedAt: s.startedAt,
              completedAt: s.completedAt,
            })),
            toolExecutions: toolExecutions.map((te) => ({
              id: te.id,
              toolId: te.toolId,
              agentId: te.agentId,
              status: te.status,
              durationMs: te.durationMs,
              errorMessage: te.errorMessage,
              createdAt: te.createdAt,
            })),
          });
        }
      }
    }

    // Refresh agent_mode conversation status honestly from latest linked task
    let latestConversation = conv;
    if (conv.module === 'agent_mode' && linkedTasks.length > 0) {
      const latestTask = linkedTasks[0].task;
      const mappedStatus = historyDb.mapAgentTaskStatusToConvStatus(latestTask.status);
      if (mappedStatus !== conv.status) {
        latestConversation = historyDb.updateConversation(conv.id, { status: mappedStatus }) || conv;
      }
    }

    // Verify whether referenced project still exists (never pretend unavailable projects are restored)
    let projectAvailable = true;
    if (conv.module === 'coding_studio' && conv.projectId) {
      projectAvailable = getWorkspaceState().projects.some((p) => p.id === conv.projectId);
    } else if (conv.module === 'agent_mode' && conv.projectId) {
      const isAdmin = req.user!.role === 'Super Admin' || req.user!.role === 'Admin';
      projectAvailable = agentDb
        .listProjectsForUser(req.user!.id, isAdmin)
        .some((p) => p.id === conv.projectId);
    }

    res.json({
      conversation: latestConversation,
      messages: msgPage.messages,
      totalMessages: msgPage.totalMessages,
      hasMoreMessages: msgPage.hasMoreMessages,
      oldestLoadedSeq: msgPage.oldestLoadedSeq,
      attachments,
      taskReferences,
      linkedTasks,
      projectAvailable,
    });
  });

  // Update conversation metadata: Rename, Pin/Unpin, Archive/Restore
  router.patch('/conversations/:id', (req: AuthenticatedRequest, res) => {
    const conv = historyDb.getConversation(req.params.id);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    if (!canAccessConversation(conv, req.user!)) {
      res.status(403).json({ error: 'Not authorized to modify this conversation.' });
      return;
    }

    const body = req.body as {
      title?: string;
      isPinned?: boolean;
      isArchived?: boolean;
    };

    if (body.title !== undefined && (typeof body.title !== 'string' || !body.title.trim())) {
      res.status(400).json({ error: 'Conversation title cannot be empty.' });
      return;
    }

    const updated = historyDb.updateConversation(conv.id, {
      title: body.title,
      isPinned: typeof body.isPinned === 'boolean' ? body.isPinned : undefined,
      isArchived: typeof body.isArchived === 'boolean' ? body.isArchived : undefined,
    });

    res.json({ conversation: updated });
  });

  // Permanent deletion (only owner or Admin/Super Admin)
  router.delete('/conversations/:id', (req: AuthenticatedRequest, res) => {
    const conv = historyDb.getConversation(req.params.id);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    if (!canAccessConversation(conv, req.user!)) {
      res.status(403).json({ error: 'Not authorized to delete this conversation.' });
      return;
    }

    const deleted = historyDb.deleteConversation(conv.id);
    syncLegacyConversationDelete?.(conv.id);
    res.json({ ok: deleted });
  });

  // Incremental message save / retry endpoint with duplicate message prevention
  router.post('/conversations/:id/messages', (req: AuthenticatedRequest, res) => {
    const conv = historyDb.getConversation(req.params.id);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    if (!canAccessConversation(conv, req.user!)) {
      res.status(403).json({ error: 'Not authorized to append to this conversation.' });
      return;
    }

    const body = req.body as {
      id?: string;
      role?: HistoryMessageRole;
      content?: string;
      messageType?: HistoryMessageType;
      model?: string | null;
      status?: HistoryMessageStatus;
      metadata?: Record<string, unknown>;
    };

    if (!body.role || !['user', 'assistant', 'system', 'tool'].includes(body.role)) {
      res.status(400).json({ error: 'Valid message role is required.' });
      return;
    }
    if (typeof body.content !== 'string' || !body.content.trim()) {
      res.status(400).json({ error: 'Message content is required.' });
      return;
    }

    const message = historyDb.upsertMessage({
      id: body.id,
      conversationId: conv.id,
      role: body.role,
      content: body.content,
      messageType: body.messageType || 'text',
      model: body.model ?? conv.model,
      status: body.status || 'completed',
      metadata: body.metadata || {},
    });

    res.status(201).json({ message });
  });

  // Resolve conversation by linked Agent Mode task ID
  router.get('/tasks/:taskId/conversation', (req: AuthenticatedRequest, res) => {
    const conv = historyDb.findConversationByTaskId(req.params.taskId);
    if (!conv) {
      res.status(404).json({ error: 'No conversation found for this task.' });
      return;
    }
    if (!canAccessConversation(conv, req.user!)) {
      res.status(403).json({ error: 'Not authorized to access this conversation.' });
      return;
    }
    res.json({ conversation: conv });
  });

  // Authorized attachment preview & download (enforces conversation access & confined storage)
  router.get('/attachments/:id/download', (req: AuthenticatedRequest, res) => {
    const att = historyDb.getAttachment(req.params.id);
    if (!att) {
      res.status(404).json({ error: 'Attachment not found.' });
      return;
    }
    const conv = historyDb.getConversation(att.conversationId);
    if (!conv || !canAccessConversation(conv, req.user!)) {
      res.status(403).json({ error: 'Not authorized to access this attachment.' });
      return;
    }

    const fileData = historyDb.readAttachmentFileBuffer(att);
    if (!fileData) {
      res.status(404).json({ error: 'Attachment file is no longer available on storage.' });
      return;
    }

    const inline = req.query.inline === '1' || req.query.inline === 'true';
    const safeFilename = fileData.fileName.replace(/["\r\n]/g, '_');
    res.setHeader('Content-Type', fileData.mimeType || 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `${inline ? 'inline' : 'attachment'}; filename="${safeFilename}"`
    );
    res.send(fileData.buffer);
  });

  return router;
}
