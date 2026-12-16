import type { AgentWorkforceDatabase } from '../agents/db.ts';
import type { QuotexDatabase } from '../quotex/db.ts';
import type { WorkspaceStoreData } from '../types.ts';
import type { HistoryDatabase } from './db.ts';

/**
 * Idempotent migration from existing JSON/SQLite module stores into the
 * unified persistent history database. Runs safely on startup without
 * creating duplicates if a conversation ID already exists.
 */
export function backfillHistoryFromLegacyStores(opts: {
  historyDb: HistoryDatabase;
  workspaceState: WorkspaceStoreData;
  agentDb: AgentWorkforceDatabase;
  quotexDb: QuotexDatabase;
}) {
  const { historyDb, workspaceState, agentDb, quotexDb } = opts;

  const userNameMap = new Map(workspaceState.users.map((u) => [u.id, u.name]));

  // 1. Legacy AI Chat conversations in osbd-workspace.json
  for (const conv of workspaceState.conversations) {
    if (!conv?.id) continue;
    const exists = historyDb.getConversation(conv.id);
    if (exists) continue;

    const createdAt = conv.createdAt || new Date().toISOString();
    const updatedAt = conv.updatedAt || createdAt;
    const lastMsgAt =
      conv.messages[conv.messages.length - 1]?.createdAt || updatedAt;

    historyDb.createConversation({
      id: conv.id,
      userId: conv.userId || 'usr-admin-1',
      userName: userNameMap.get(conv.userId) || 'OSBD Team',
      title: conv.title || undefined,
      firstPromptForTitle: conv.messages.find((m) => m.role === 'user')?.content || '',
      module: 'ai_chat',
      status: 'completed',
      model: conv.model || null,
      createdAt,
      updatedAt,
      lastMessageAt: lastMsgAt,
    });

    for (const msg of conv.messages) {
      historyDb.upsertMessage({
        id: msg.id,
        conversationId: conv.id,
        role: msg.role,
        content: msg.content,
        messageType: 'text',
        model: msg.model || conv.model || null,
        metadata: {
          tokensUsed: msg.tokensUsed,
          citations: msg.citations,
          legacyAttachments: msg.attachments,
        },
        status: 'completed',
        createdAt: msg.createdAt || createdAt,
      });
    }
  }

  // 2. Legacy Agent Mode sessions & tasks in osbd-agents.db
  try {
    const sessions = agentDb.db
      .prepare('SELECT * FROM agent_sessions ORDER BY updated_at DESC LIMIT 200')
      .all() as Array<Record<string, unknown>>;

    for (const s of sessions) {
      const sid = String(s.id);
      if (historyDb.getConversation(sid)) continue;

      const projectId = String(s.project_id || 'proj-default-osbd');
      const proj = agentDb.db
        .prepare('SELECT name FROM project_workspaces WHERE id = ?')
        .get(projectId) as { name?: string } | undefined;

      const msgs = agentDb.listSessionMessages(sid);
      const firstUser = msgs.find((m) => m.role === 'user')?.content || String(s.title || '');
      const lastTaskId = [...msgs].reverse().find((m) => m.taskId)?.taskId || null;
      const linkedTask = lastTaskId ? agentDb.getTask(lastTaskId) : null;

      const convStatus = linkedTask
        ? historyDb.mapAgentTaskStatusToConvStatus(linkedTask.status)
        : 'active';

      historyDb.createConversation({
        id: sid,
        userId: String(s.user_id || 'usr-admin-1'),
        userName: userNameMap.get(String(s.user_id || '')) || 'OSBD Team',
        firstPromptForTitle: firstUser,
        title: String(s.title || '').trim() || undefined,
        module: 'agent_mode',
        status: convStatus,
        projectId,
        projectName: proj?.name || 'OSBD Enterprise Operations',
        metadata: { executionMode: String(s.execution_mode || 'SUPERVISED_AGENT') },
        createdAt: String(s.created_at),
        updatedAt: String(s.updated_at),
        lastMessageAt: msgs[msgs.length - 1]?.createdAt || String(s.updated_at),
      });

      for (const m of msgs) {
        historyDb.upsertMessage({
          id: m.id,
          conversationId: sid,
          role: m.role,
          content: m.content,
          messageType: m.role === 'assistant' ? 'result' : 'text',
          metadata: {
            agentId: m.agentId,
            taskId: m.taskId,
            sources: m.sources,
          },
          status: m.role === 'assistant' && linkedTask?.status === 'Failed' ? 'failed' : 'completed',
          createdAt: m.createdAt,
        });
        if (m.taskId) {
          historyDb.linkTaskReference({
            conversationId: sid,
            taskId: m.taskId,
            module: 'agent_mode',
            projectId,
          });
        }
      }
    }
  } catch {
    // ignore if agent_sessions unavailable
  }

  // 3. Legacy Quotex Research Lab AI assistant sessions
  try {
    const qSessions = quotexDb.listResearchSessions(60);
    for (const qs of qSessions) {
      if (historyDb.getConversation(qs.id)) continue;
      historyDb.createConversation({
        id: qs.id,
        userId: qs.userId || 'usr-admin-1',
        userName: qs.userName || userNameMap.get(qs.userId) || 'OSBD Team',
        firstPromptForTitle: qs.question || `${qs.symbol} ${qs.timeframe} Research`,
        module: 'quotex_lab',
        status: 'completed',
        projectName: `${qs.symbol} (${qs.timeframe})`,
        model: qs.modelUsed || null,
        metadata: {
          symbol: qs.symbol,
          timeframe: qs.timeframe,
          datasetId: qs.datasetId || null,
          sessionType: qs.sessionType,
        },
        createdAt: qs.createdAt,
        updatedAt: qs.createdAt,
        lastMessageAt: qs.createdAt,
      });
      if (qs.question) {
        historyDb.upsertMessage({
          id: `${qs.id}-q`,
          conversationId: qs.id,
          role: 'user',
          content: qs.question,
          messageType: 'research',
          createdAt: qs.createdAt,
        });
      }
      if (qs.responseMarkdown) {
        historyDb.upsertMessage({
          id: `${qs.id}-a`,
          conversationId: qs.id,
          role: 'assistant',
          content: qs.responseMarkdown,
          messageType: 'research',
          model: qs.modelUsed || null,
          metadata: qs.groundedMetadata || {},
          createdAt: qs.createdAt,
        });
      }
    }
  } catch {
    // ignore if quotex sessions unavailable
  }
}
