import crypto from 'crypto';
import express from 'express';
import type {
  AgentTaskPlan,
  ExecutionMode,
  MemoryCategory,
  ScheduleType,
  WorkflowNodeType,
} from '../../src/lib/agentTypes.ts';
import { aiRateLimit, requireAuth, requireRoles, type AuthenticatedRequest } from '../auth.ts';
import { computeCostUsd, providerRegistry } from '../providers/geminiProvider.ts';
import type { QuotexDatabase } from '../quotex/db.ts';
import { workspaceStore } from '../store.ts';
import type { WorkspaceUser } from '../types.ts';
import { AgentExecutor } from './agentExecutor.ts';
import type { AgentWorkforceDatabase } from './db.ts';
import { AgentMemoryService, PathTraversalError, ProjectAccessDeniedError } from './memoryService.ts';
import { AgentSchedulerWorker, computeNextRunAt } from './scheduler.ts';
import { AgentTaskEngine } from './taskEngine.ts';
import { AgentToolGateway, ApprovalRequiredError, ToolSecurityError } from './toolGateway.ts';
import { WorkflowExecutionEngine } from './workflowEngine.ts';
import { historyDb as defaultHistoryDb, type HistoryDatabase } from '../history/db.ts';
import { canAccessConversation } from '../history/routes.ts';

export interface AgentSubsystem {
  router: express.Router;
  worker: AgentSchedulerWorker;
  db: AgentWorkforceDatabase;
  memory: AgentMemoryService;
  tools: AgentToolGateway;
  executor: AgentExecutor;
  taskEngine: AgentTaskEngine;
  workflowEngine: WorkflowExecutionEngine;
}

export function createAgentWorkforceSubsystem(deps: {
  db: AgentWorkforceDatabase;
  quotexDb: QuotexDatabase;
  historyDb?: HistoryDatabase;
}): AgentSubsystem {
  const { db, quotexDb } = deps;
  const histDb = deps.historyDb ?? defaultHistoryDb;

  const recordGeminiUsage = (opts: {
    userId: string;
    userName: string;
    model: string;
    inputTokens: number;
    outputTokens: number;
    latencyMs: number;
  }) => {
    const modelCfg = workspaceStore.state.models.find((m) => m.id === opts.model);
    workspaceStore.recordUsage({
      userId: opts.userId,
      userName: opts.userName,
      category: 'agent',
      model: opts.model,
      inputTokens: opts.inputTokens,
      outputTokens: opts.outputTokens,
      totalTokens: opts.inputTokens + opts.outputTokens,
      imagesGenerated: 0,
      videosGenerated: 0,
      estimatedCostUsd: computeCostUsd(modelCfg, opts.inputTokens, opts.outputTokens),
      latencyMs: opts.latencyMs,
    });
  };

  const memory = new AgentMemoryService(db);
  const tools = new AgentToolGateway({
    db,
    memory,
    providerRegistry,
    quotexDb,
    getUsageMode: () => workspaceStore.state.aiUsageMode,
    recordGeminiUsage,
  });
  const executor = new AgentExecutor({
    db,
    memory,
    tools,
    providerRegistry,
    getUsageMode: () => workspaceStore.state.aiUsageMode,
    recordGeminiUsage,
  });
  const taskEngine = new AgentTaskEngine({ db, executor });
  const workflowEngine = new WorkflowExecutionEngine({ db, executor, tools });
  const worker = new AgentSchedulerWorker({
    db,
    taskEngine,
    workflowEngine,
    resolveUser: (userId) =>
      workspaceStore.state.users.find((u) => u.id === userId) || workspaceStore.state.users[0],
  });

  const router = express.Router();
  router.use(requireAuth);

  const isUserAdmin = (user: WorkspaceUser) => user.role === 'Super Admin' || user.role === 'Admin';

  const checkProject = (req: AuthenticatedRequest, res: express.Response, projectId: string): boolean => {
    try {
      memory.assertProjectAccess(projectId, req.user!.id, req.user!.name, isUserAdmin(req.user!));
      return true;
    } catch (err) {
      if (err instanceof ProjectAccessDeniedError) {
        res.status(err.statusCode).json({ error: err.message });
        return false;
      }
      res.status(403).json({ error: 'Project access denied.' });
      return false;
    }
  };

  const checkFreeCap = (req: AuthenticatedRequest, res: express.Response): boolean => {
    const protection = workspaceStore.getCostProtectionSummary();
    if (protection.quotaExhausted) {
      res.status(429).json({
        error: `Daily free-tier safety cap reached (${protection.dailyRequestsUsed}/${protection.dailyRequestLimit} requests). Halted safely with zero paid fallback.`,
      });
      return false;
    }
    void req;
    return true;
  };

  const syncTaskToHistory = (taskId: string) => {
    const task = db.getTask(taskId);
    if (!task) return;
    const conv = histDb.findConversationByTaskId(task.id);
    if (!conv) return;
    const mappedStatus = histDb.mapAgentTaskStatusToConvStatus(task.status);
    histDb.updateConversation(conv.id, { status: mappedStatus });
    if (task.resultMarkdown || task.status === 'Failed' || task.status === 'Cancelled') {
      const content =
        task.resultMarkdown ||
        task.errorMessage ||
        `Task status updated: ${task.status}`;
      histDb.upsertMessage({
        id: `htask-res-${task.id}`,
        conversationId: conv.id,
        role: 'assistant',
        content,
        messageType: task.status === 'Failed' ? 'error' : 'result',
        status:
          task.status === 'Failed'
            ? 'failed'
            : task.status === 'Pending Approval'
            ? 'pending_approval'
            : 'completed',
        metadata: {
          taskId: task.id,
          agentId: task.assignedAgentId,
          taskStatus: task.status,
          progressPct: task.progressPct,
        },
      });
    }
  };

  // =========================================================================
  // PROJECTS & MEMBERS
  // =========================================================================
  router.get('/projects', (req: AuthenticatedRequest, res) => {
    const projects = db.listProjectsForUser(req.user!.id, isUserAdmin(req.user!));
    res.json({ projects });
  });

  router.post('/projects', (req: AuthenticatedRequest, res) => {
    const { name, description } = req.body as { name?: string; description?: string };
    if (!name?.trim()) {
      res.status(400).json({ error: 'Project name is required.' });
      return;
    }
    const project = db.createProject(name, description || '', req.user!.id, req.user!.name);
    db.recordAudit({
      actorId: req.user!.id,
      actorName: req.user!.name,
      actorRole: req.user!.role,
      action: 'AGENT_PROJECT_CREATED',
      targetType: 'project',
      targetId: project.id,
      outcome: 'success',
    });
    res.status(201).json({ project });
  });

  // =========================================================================
  // AGENTS DIRECTORY, CREATION, EDITING & VERSION HISTORY
  // =========================================================================
  router.get('/agents', (_req, res) => {
    res.json({ agents: db.listAgents(true) });
  });

  router.post('/agents', requireRoles(['Super Admin', 'Admin']), (req: AuthenticatedRequest, res) => {
    const body = req.body as Partial<{
      name: string;
      role: string;
      goal: string;
      backstory: string;
      systemPrompt: string;
      allowedTools: string[];
      allowedAgents: string[];
      modelName: string;
      temperature: number;
      maxTokens: number;
      executionTimeoutSec: number;
      maxRetries: number;
      memoryScope: 'project' | 'global';
      requireApproval: boolean;
    }>;

    if (!body.name?.trim() || !body.role?.trim() || !body.goal?.trim()) {
      res.status(400).json({ error: 'Agent name, role, and goal are required.' });
      return;
    }
    const modelName = body.modelName || 'gemini-3.5-flash-lite';
    if (workspaceStore.state.aiUsageMode === 'FREE_ONLY' && !['gemini-4-hydrogen', 'gemini-3.5-flash-lite'].includes(modelName)) {
      res.status(403).json({ error: `Model "${modelName}" is blocked under FREE_ONLY mode.` });
      return;
    }

    const agent = db.createAgent(
      {
        name: body.name.trim(),
        role: body.role.trim(),
        goal: body.goal.trim(),
        backstory: body.backstory?.trim() || 'Specialized OSBD team agent.',
        systemPrompt: body.systemPrompt?.trim() || `You are ${body.name.trim()}. ${body.goal.trim()}`,
        allowedTools: Array.isArray(body.allowedTools) ? body.allowedTools : ['knowledge_search', 'project_memory_read'],
        allowedAgents: Array.isArray(body.allowedAgents) ? body.allowedAgents : ['agent-qa'],
        modelName,
        temperature: Math.min(1, Math.max(0, Number(body.temperature ?? 0.3))),
        maxTokens: Math.min(16384, Math.max(256, Number(body.maxTokens ?? 4096))),
        executionTimeoutSec: Math.min(300, Math.max(10, Number(body.executionTimeoutSec ?? 90))),
        maxRetries: Math.min(5, Math.max(0, Number(body.maxRetries ?? 2))),
        memoryScope: body.memoryScope === 'global' ? 'global' : 'project',
        requireApproval: Boolean(body.requireApproval),
      },
      req.user!.id
    );
    db.recordAudit({
      actorId: req.user!.id,
      actorName: req.user!.name,
      actorRole: req.user!.role,
      action: 'AGENT_CREATED',
      targetType: 'agent',
      targetId: agent.id,
      outcome: 'success',
    });
    res.status(201).json({ agent });
  });

  router.patch('/agents/:id', requireRoles(['Super Admin', 'Admin']), (req: AuthenticatedRequest, res) => {
    const body = req.body as Record<string, unknown>;
    if (
      typeof body.modelName === 'string' &&
      workspaceStore.state.aiUsageMode === 'FREE_ONLY' &&
      !['gemini-4-hydrogen', 'gemini-3.5-flash-lite'].includes(body.modelName)
    ) {
      res.status(403).json({ error: `Model "${body.modelName}" is blocked under FREE_ONLY mode.` });
      return;
    }
    const updated = db.updateAgent(req.params.id, body, req.user!.id);
    if (!updated) {
      res.status(404).json({ error: 'Agent not found.' });
      return;
    }
    db.recordAudit({
      actorId: req.user!.id,
      actorName: req.user!.name,
      actorRole: req.user!.role,
      action: 'AGENT_UPDATED',
      targetType: 'agent',
      targetId: updated.id,
      outcome: 'success',
    });
    res.json({ agent: updated });
  });

  router.get('/agents/:id/versions', (req, res) => {
    res.json({ versions: db.listAgentVersions(req.params.id) });
  });

  // =========================================================================
  // SESSIONS & COMMAND BAR EXECUTION
  // =========================================================================
  router.get('/sessions', (req: AuthenticatedRequest, res) => {
    const projectId = String(req.query.projectId || 'proj-default-osbd');
    if (!checkProject(req, res, projectId)) return;
    res.json({ sessions: db.listSessions(projectId, req.user!.id) });
  });

  router.get('/sessions/:id/messages', (req: AuthenticatedRequest, res) => {
    res.json({ messages: db.listSessionMessages(req.params.id) });
  });

  router.post('/command', aiRateLimit, async (req: AuthenticatedRequest, res) => {
    const {
      projectId = 'proj-default-osbd',
      sessionId,
      historyConversationId,
      prompt,
      executionMode = 'SUPERVISED_AGENT',
      preferredAgentId,
      workflowId,
      autoExecute = true,
    } = req.body as {
      projectId?: string;
      sessionId?: string;
      historyConversationId?: string;
      prompt?: string;
      executionMode?: ExecutionMode;
      preferredAgentId?: string;
      workflowId?: string | null;
      autoExecute?: boolean;
    };

    if (!checkProject(req, res, projectId) || !checkFreeCap(req, res)) return;
    if (!prompt?.trim()) {
      res.status(400).json({ error: 'Command prompt is required.' });
      return;
    }

    let histConv = historyConversationId ? histDb.getConversation(historyConversationId) : null;
    if (histConv && !canAccessConversation(histConv, req.user!)) {
      res.status(403).json({ error: 'You do not have permission to continue this conversation.' });
      return;
    }

    const activeSession =
      sessionId ||
      db.createSession({
        projectId,
        userId: req.user!.id,
        title: prompt.trim().slice(0, 56),
        executionMode,
        agentId: preferredAgentId || 'agent-master',
      }).id;

    const projectRow = db.db
      .prepare('SELECT name FROM project_workspaces WHERE id = ?')
      .get(projectId) as { name?: string } | undefined;
    const projectName = projectRow?.name || 'OSBD Enterprise Operations';
    if (!histConv) {
      histConv = histDb.createConversation({
        userId: req.user!.id,
        userName: req.user!.name,
        firstPromptForTitle: prompt.trim(),
        module: 'agent_mode',
        status: 'streaming',
        projectId,
        projectName,
        model: preferredAgentId || 'agent-master',
        metadata: { executionMode, sessionId: activeSession },
      });
    } else {
      histDb.updateConversation(histConv.id, {
        status: 'streaming',
        projectId,
        projectName,
      });
    }

    db.addSessionMessage({
      sessionId: activeSession,
      role: 'user',
      agentId: null,
      content: prompt.trim(),
      taskId: null,
      sources: [],
    });

    const userHistMsg = histDb.upsertMessage({
      conversationId: histConv.id,
      role: 'user',
      content: prompt.trim(),
      messageType: 'text',
      model: preferredAgentId || 'agent-master',
      status: 'completed',
      metadata: { executionMode, projectId },
    });

    // Link referenced project knowledge documents if present in the prompt
    const attachedMatch = prompt.match(/\[Attached project files:\s*([^\]]+)\]/i);
    if (attachedMatch) {
      const names = attachedMatch[1]
        .split(',')
        .map((n) => n.trim())
        .filter(Boolean);
      const docs = db.listKnowledgeDocuments(projectId);
      for (const fname of names) {
        const matched = docs.find((d) => d.filename === fname);
        if (matched) {
          histDb.registerAttachmentReference({
            conversationId: histConv.id,
            messageId: userHistMsg.id,
            fileName: matched.filename,
            fileType: matched.mimeType,
            storageReference: `kdoc:${projectId}:${matched.id}`,
            sizeBytes: matched.sizeBytes,
          });
        }
      }
    }

    // If a workflow was explicitly chosen in Command Bar, run the DAG workflow directly
    if (workflowId) {
      try {
        const exec = await workflowEngine.executeWorkflow({
          workflowId,
          projectId,
          user: req.user!,
          initialInput: { prompt: prompt.trim() },
        });
        const linkedTask = exec.taskId ? db.getTask(exec.taskId) : null;
        const wfContent = linkedTask?.resultMarkdown || `Workflow execution status: ${exec.status}`;
        db.addSessionMessage({
          sessionId: activeSession,
          role: 'assistant',
          agentId: 'agent-master',
          content: wfContent,
          taskId: linkedTask?.id || null,
          sources: [],
        });
        if (linkedTask) {
          histDb.linkTaskReference({
            conversationId: histConv.id,
            taskId: linkedTask.id,
            module: 'agent_mode',
            projectId,
          });
        }
        histDb.upsertMessage({
          id: linkedTask ? `htask-res-${linkedTask.id}` : undefined,
          conversationId: histConv.id,
          role: 'assistant',
          content: wfContent,
          messageType: 'result',
          model: 'agent-master',
          status: linkedTask?.status === 'Failed' ? 'failed' : 'completed',
          metadata: { workflowId, taskId: linkedTask?.id || null },
        });
        histDb.updateConversation(histConv.id, {
          status: linkedTask
            ? histDb.mapAgentTaskStatusToConvStatus(linkedTask.status)
            : 'completed',
        });
        res.status(201).json({
          sessionId: activeSession,
          historyConversationId: histConv.id,
          task: linkedTask,
          steps: linkedTask ? db.listTaskSteps(linkedTask.id) : [],
          workflowExecution: exec,
        });
        return;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        histDb.upsertMessage({
          conversationId: histConv.id,
          role: 'assistant',
          content: `Workflow failed: ${msg}`,
          messageType: 'error',
          status: 'failed',
        });
        histDb.updateConversation(histConv.id, { status: 'failed' });
        res.status(400).json({ error: msg, historyConversationId: histConv.id });
        return;
      }
    }

    const result = await taskEngine.createAndPlanTask({
      projectId,
      user: req.user!,
      prompt: prompt.trim(),
      executionMode,
      preferredAgentId,
      autoExecute,
    });

    const assistantText =
      result.task.resultMarkdown ||
      (result.task.status === 'Pending Approval'
        ? `Task paused for Human Approval: ${result.task.title}`
        : result.task.status === 'Waiting for Input'
        ? `Plan prepared (${result.steps.length} steps). Review & run in Task Manager.`
        : result.task.errorMessage || `Task status: ${result.task.status}`);

    db.addSessionMessage({
      sessionId: activeSession,
      role: 'assistant',
      agentId: result.task.assignedAgentId,
      content: assistantText,
      taskId: result.task.id,
      sources: [],
    });

    histDb.linkTaskReference({
      conversationId: histConv.id,
      taskId: result.task.id,
      module: 'agent_mode',
      projectId,
    });
    histDb.upsertMessage({
      id: `htask-res-${result.task.id}`,
      conversationId: histConv.id,
      role: 'assistant',
      content: assistantText,
      messageType: result.task.status === 'Failed' ? 'error' : 'result',
      model: result.task.assignedAgentId,
      status:
        result.task.status === 'Failed'
          ? 'failed'
          : result.task.status === 'Pending Approval'
          ? 'pending_approval'
          : 'completed',
      metadata: {
        taskId: result.task.id,
        agentId: result.task.assignedAgentId,
        taskStatus: result.task.status,
        progressPct: result.task.progressPct,
      },
    });
    histDb.updateConversation(histConv.id, {
      status: histDb.mapAgentTaskStatusToConvStatus(result.task.status),
    });

    workspaceStore.addActivity({
      userId: req.user!.id,
      userName: req.user!.name,
      category: 'agent',
      title: `Agent Mode: ${result.task.title.slice(0, 44)}`,
      status:
        result.task.status === 'Completed'
          ? 'Completed'
          : result.task.status === 'Pending Approval'
          ? 'Awaiting Approval'
          : result.task.status === 'Failed'
          ? 'Failed'
          : 'In Progress',
      targetId: result.task.id,
    });

    res.status(201).json({
      sessionId: activeSession,
      historyConversationId: histConv.id,
      task: result.task,
      steps: result.steps,
    });
  });

  // =========================================================================
  // TASKS MANAGER, PLAN EDITOR, CHECKPOINTS & CONTROLS
  // =========================================================================
  router.get('/tasks', (req: AuthenticatedRequest, res) => {
    const projectId = req.query.projectId ? String(req.query.projectId) : undefined;
    if (projectId && !checkProject(req, res, projectId)) return;
    const status = req.query.status ? String(req.query.status) : undefined;
    res.json({ tasks: db.listTasks({ projectId, status, limit: 60 }) });
  });

  router.get('/tasks/:id', (req: AuthenticatedRequest, res) => {
    const task = db.getTask(req.params.id);
    if (!task) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    if (!checkProject(req, res, task.projectId)) return;
    syncTaskToHistory(task.id);
    res.json({
      task,
      steps: db.listTaskSteps(task.id),
      dependencies: db.listTaskDependencies(task.id),
      checkpoints: db.listCheckpoints(task.id),
      delegations: db.listDelegations(task.id),
      communications: db.listCommunications(task.id),
      toolExecutions: db.listToolExecutions(task.id, 40),
    });
  });

  router.put('/tasks/:id/plan', async (req: AuthenticatedRequest, res) => {
    const task = db.getTask(req.params.id);
    if (!task) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    if (!checkProject(req, res, task.projectId)) return;
    const { plan, runNow } = req.body as { plan?: AgentTaskPlan; runNow?: boolean };
    if (!plan || !Array.isArray(plan.steps) || plan.steps.length === 0) {
      res.status(400).json({ error: 'Plan with at least one step is required.' });
      return;
    }
    const updated = await taskEngine.updatePlanAndRun(task.id, plan, req.user!, runNow !== false);
    syncTaskToHistory(task.id);
    res.json(updated);
  });

  router.post('/tasks/:id/pause', (req: AuthenticatedRequest, res) => {
    const task = db.getTask(req.params.id);
    if (!task) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    if (!checkProject(req, res, task.projectId)) return;
    const paused = taskEngine.pauseTask(task.id);
    syncTaskToHistory(task.id);
    res.json({ task: paused });
  });

  router.post('/tasks/:id/cancel', (req: AuthenticatedRequest, res) => {
    const task = db.getTask(req.params.id);
    if (!task) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    if (!checkProject(req, res, task.projectId)) return;
    const cancelled = taskEngine.cancelTask(task.id);
    syncTaskToHistory(task.id);
    res.json({ task: cancelled });
  });

  router.post('/tasks/:id/resume', async (req: AuthenticatedRequest, res) => {
    const task = db.getTask(req.params.id);
    if (!task) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    if (!checkProject(req, res, task.projectId) || !checkFreeCap(req, res)) return;
    try {
      const updated = await taskEngine.resumeOrRetryTask(task.id, req.user!);
      syncTaskToHistory(task.id);
      res.json({ task: updated, steps: db.listTaskSteps(task.id) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/tasks/:id/duplicate', (req: AuthenticatedRequest, res) => {
    const task = db.getTask(req.params.id);
    if (!task) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    if (!checkProject(req, res, task.projectId)) return;
    res.status(201).json({ task: taskEngine.duplicateTask(task.id, req.user!) });
  });

  // =========================================================================
  // WORKFLOW BUILDER & EXECUTION
  // =========================================================================
  router.get('/workflows', (req: AuthenticatedRequest, res) => {
    const projectId = req.query.projectId ? String(req.query.projectId) : 'proj-default-osbd';
    if (!checkProject(req, res, projectId)) return;
    res.json({
      workflows: db.listWorkflows(projectId),
      executions: db.listWorkflowExecutions(undefined, 30),
    });
  });

  router.post('/workflows', (req: AuthenticatedRequest, res) => {
    const body = req.body as {
      id?: string;
      projectId?: string;
      name?: string;
      description?: string;
      triggerType?: 'manual' | 'scheduled' | 'command';
      nodes?: Array<{
        id: string;
        nodeType: WorkflowNodeType;
        label: string;
        agentId?: string | null;
        config?: Record<string, unknown>;
        posX: number;
        posY: number;
      }>;
      edges?: Array<{
        id?: string;
        sourceNodeId: string;
        targetNodeId: string;
        conditionLabel?: string | null;
        conditionExpr?: string | null;
      }>;
    };

    const projectId = body.projectId || 'proj-default-osbd';
    if (!checkProject(req, res, projectId)) return;
    if (!body.name?.trim() || !Array.isArray(body.nodes) || body.nodes.length === 0) {
      res.status(400).json({ error: 'Workflow name and nodes are required.' });
      return;
    }
    const wf = db.saveWorkflow({
      id: body.id,
      projectId,
      name: body.name,
      description: body.description || '',
      triggerType: body.triggerType || 'manual',
      createdBy: req.user!.id,
      nodes: body.nodes,
      edges: body.edges || [],
    });
    res.status(201).json({ workflow: wf });
  });

  router.delete('/workflows/:id', (req: AuthenticatedRequest, res) => {
    const deleted = db.deleteWorkflow(req.params.id);
    if (!deleted) {
      res.status(400).json({ error: 'Built-in templates cannot be deleted or workflow was not found.' });
      return;
    }
    res.json({ ok: true });
  });

  router.post('/workflows/:id/execute', aiRateLimit, async (req: AuthenticatedRequest, res) => {
    const wf = db.getWorkflow(req.params.id);
    if (!wf) {
      res.status(404).json({ error: 'Workflow not found.' });
      return;
    }
    const projectId = String((req.body as { projectId?: string }).projectId || wf.projectId);
    if (!checkProject(req, res, projectId) || !checkFreeCap(req, res)) return;
    try {
      const execution = await workflowEngine.executeWorkflow({
        workflowId: wf.id,
        projectId,
        user: req.user!,
        initialInput: req.body as Record<string, unknown>,
      });
      res.json({ execution });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // =========================================================================
  // HUMAN APPROVAL CENTER
  // =========================================================================
  router.get('/approvals', (req, res) => {
    const status = req.query.status ? String(req.query.status) : 'all';
    res.json({ approvals: db.listApprovals(status) });
  });

  router.post('/approvals/:id/decide', async (req: AuthenticatedRequest, res) => {
    const { decision, note } = req.body as {
      decision?: 'approved' | 'rejected' | 'changes_requested';
      note?: string;
    };
    if (!decision || !['approved', 'rejected', 'changes_requested'].includes(decision)) {
      res.status(400).json({ error: 'Valid decision (approved | rejected | changes_requested) is required.' });
      return;
    }
    try {
      const updated = db.decideApproval(req.params.id, decision, req.user!.id, req.user!.name, note || '');
      if (!updated) {
        res.status(404).json({ error: 'Approval request not found.' });
        return;
      }

      db.recordAudit({
        actorId: req.user!.id,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: `APPROVAL_${decision.toUpperCase()}`,
        targetType: 'approval_request',
        targetId: updated.id,
        details: { taskId: updated.taskId, actionType: updated.actionType, note },
        outcome: decision === 'approved' ? 'success' : 'denied',
      });

      if (decision === 'approved') {
        if (updated.workflowExecutionId) {
          await workflowEngine.executeWorkflow({
            workflowId: db.getWorkflowExecution(updated.workflowExecutionId)!.workflowId,
            projectId: 'proj-default-osbd',
            user: req.user!,
            existingExecutionId: updated.workflowExecutionId,
            approvedApprovalId: updated.id,
          });
        } else if (updated.taskId) {
          await taskEngine.resumeOrRetryTask(updated.taskId, req.user!, updated.id);
        }
      } else if (updated.taskId) {
        db.updateTask(updated.taskId, {
          status: decision === 'rejected' ? 'Cancelled' : 'Waiting for Input',
          errorMessage: `Operator decision: ${decision}${note ? ` — ${note}` : ''}`,
        });
      }

      if (updated.taskId) {
        syncTaskToHistory(updated.taskId);
      }

      res.json({
        approval: db.getApprovalRequest(updated.id),
        task: updated.taskId ? db.getTask(updated.taskId) : null,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // =========================================================================
  // BROWSER RESEARCH (GROUNDED SEARCH + SSRF-SAFE READER)
  // =========================================================================
  router.post('/browser-research', aiRateLimit, async (req: AuthenticatedRequest, res) => {
    const { projectId = 'proj-default-osbd', mode = 'search', queryOrUrl } = req.body as {
      projectId?: string;
      mode?: 'search' | 'read_url';
      queryOrUrl?: string;
    };
    if (!checkProject(req, res, projectId) || !checkFreeCap(req, res)) return;
    if (!queryOrUrl?.trim()) {
      res.status(400).json({ error: 'Search query or URL is required.' });
      return;
    }

    const researchAgent = db.getAgent('agent-research') || db.getAgent('agent-master')!;
    const toolId = mode === 'read_url' ? 'web_page_reader' : 'web_search_grounded';
    const input = mode === 'read_url' ? { url: queryOrUrl.trim() } : { query: queryOrUrl.trim() };

    try {
      const result = await tools.executeRegisteredTool(toolId, input, {
        taskId: `br-${crypto.randomUUID().slice(0, 6)}`,
        stepId: null,
        projectId,
        user: req.user!,
        agent: researchAgent,
      });
      res.json({ toolId, ...result });
    } catch (err) {
      if (err instanceof ToolSecurityError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      if (err instanceof ApprovalRequiredError) {
        res.status(409).json({ error: err.message, approvalId: err.approvalId });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // =========================================================================
  // FILES, KNOWLEDGE COLLECTIONS & PROJECT MEMORY
  // =========================================================================
  router.get('/files', (req: AuthenticatedRequest, res) => {
    const projectId = String(req.query.projectId || 'proj-default-osbd');
    if (!checkProject(req, res, projectId)) return;
    res.json({
      collections: memory.listCollections(projectId),
      documents: db.listKnowledgeDocuments(projectId),
    });
  });

  router.post('/files/upload', (req: AuthenticatedRequest, res) => {
    const { projectId = 'proj-default-osbd', collectionId, filename, mimeType, content, isBase64 } = req.body as {
      projectId?: string;
      collectionId?: string;
      filename?: string;
      mimeType?: string;
      content?: string;
      isBase64?: boolean;
    };
    if (!checkProject(req, res, projectId)) return;
    if (!filename?.trim() || typeof content !== 'string') {
      res.status(400).json({ error: 'Filename and content are required.' });
      return;
    }
    try {
      const document = memory.uploadFile({
        projectId,
        collectionId,
        filename,
        mimeType: mimeType || 'text/plain',
        contentTextOrBase64: content,
        isBase64: Boolean(isBase64),
        createdBy: req.user!.id,
      });
      res.status(201).json({ document });
    } catch (err) {
      const code = err instanceof PathTraversalError ? err.statusCode : 400;
      res.status(code).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/files/export', (req: AuthenticatedRequest, res) => {
    const { projectId = 'proj-default-osbd', filename, format = 'md', content } = req.body as {
      projectId?: string;
      filename?: string;
      format?: 'md' | 'txt' | 'csv' | 'json' | 'pdf';
      content?: string;
    };
    if (!checkProject(req, res, projectId)) return;
    if (!filename?.trim() || !content?.trim()) {
      res.status(400).json({ error: 'Filename and content are required.' });
      return;
    }
    const document = memory.exportDeliverableFile({
      projectId,
      filename,
      format,
      content,
      createdBy: req.user!.id,
    });
    res.status(201).json({ document });
  });

  router.get('/files/:id/download', (req: AuthenticatedRequest, res) => {
    const projectId = String(req.query.projectId || 'proj-default-osbd');
    if (!checkProject(req, res, projectId)) return;
    const found = memory.readDocumentFileBuffer(projectId, req.params.id);
    if (!found) {
      res.status(404).json({ error: 'Document not found in this project.' });
      return;
    }
    res.setHeader('Content-Type', found.doc.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${found.doc.filename}"`);
    res.send(found.buffer);
  });

  router.delete('/files/:id', (req: AuthenticatedRequest, res) => {
    const projectId = String(req.query.projectId || 'proj-default-osbd');
    if (!checkProject(req, res, projectId)) return;
    const ok = memory.deleteDocument(projectId, req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    res.json({ ok: true });
  });

  router.get('/memory', (req: AuthenticatedRequest, res) => {
    const projectId = String(req.query.projectId || 'proj-default-osbd');
    if (!checkProject(req, res, projectId)) return;
    const category = req.query.category ? (String(req.query.category) as MemoryCategory) : undefined;
    res.json({ memories: memory.listMemory(projectId, category) });
  });

  router.post('/memory', (req: AuthenticatedRequest, res) => {
    const { id, projectId = 'proj-default-osbd', category = 'project_memory', title, content } = req.body as {
      id?: string;
      projectId?: string;
      category?: MemoryCategory;
      title?: string;
      content?: string;
    };
    if (!checkProject(req, res, projectId)) return;
    if (!title?.trim() || !content?.trim()) {
      res.status(400).json({ error: 'Memory title and content are required.' });
      return;
    }
    const entry = memory.saveMemory({
      id,
      projectId,
      category,
      title: title.trim(),
      content: content.trim(),
      createdBy: req.user!.id,
    });
    res.status(201).json({ entry });
  });

  router.delete('/memory/:id', (req: AuthenticatedRequest, res) => {
    const projectId = String(req.query.projectId || 'proj-default-osbd');
    if (!checkProject(req, res, projectId)) return;
    res.json({ ok: memory.deleteMemory(projectId, req.params.id) });
  });

  // =========================================================================
  // TOOL REGISTRY CENTER
  // =========================================================================
  router.get('/tools', (_req, res) => {
    res.json({
      tools: db.listTools(),
      recentExecutions: db.listToolExecutions(undefined, 40),
    });
  });

  router.patch('/tools/:id', requireRoles(['Super Admin', 'Admin']), (req: AuthenticatedRequest, res) => {
    const tool = db.getTool(req.params.id);
    if (!tool) {
      res.status(404).json({ error: 'Tool not found.' });
      return;
    }
    const { enabled, requiresApproval, rateLimitPerMin } = req.body as {
      enabled?: boolean;
      requiresApproval?: boolean;
      rateLimitPerMin?: number;
    };
    if (enabled === true && workspaceStore.state.aiUsageMode === 'FREE_ONLY' && !tool.freeOnlyAllowed) {
      res.status(403).json({
        error: `Tool "${tool.name}" is blocked by FREE_ONLY cost protection and cannot be enabled.`,
      });
      return;
    }
    const updated = db.updateTool(tool.id, { enabled, requiresApproval, rateLimitPerMin });
    db.recordAudit({
      actorId: req.user!.id,
      actorName: req.user!.name,
      actorRole: req.user!.role,
      action: 'TOOL_CONFIG_UPDATED',
      targetType: 'tool',
      targetId: tool.id,
      outcome: 'success',
    });
    res.json({ tool: updated });
  });

  // =========================================================================
  // SCHEDULER & NOTIFICATIONS
  // =========================================================================
  router.get('/schedules', (req: AuthenticatedRequest, res) => {
    const projectId = String(req.query.projectId || 'proj-default-osbd');
    if (!checkProject(req, res, projectId)) return;
    res.json({
      schedules: db.listScheduledTasks(projectId),
      notifications: db.listNotifications(req.user!.id),
    });
  });

  router.post('/schedules', (req: AuthenticatedRequest, res) => {
    const {
      projectId = 'proj-default-osbd',
      name,
      prompt,
      agentId = 'agent-master',
      workflowId = null,
      executionMode = 'SUPERVISED_AGENT',
      scheduleType = 'daily',
      cronOrInterval = '60m',
      timezone = 'UTC',
      nextRunAt,
    } = req.body as {
      projectId?: string;
      name?: string;
      prompt?: string;
      agentId?: string;
      workflowId?: string | null;
      executionMode?: ExecutionMode;
      scheduleType?: ScheduleType;
      cronOrInterval?: string;
      timezone?: string;
      nextRunAt?: string;
    };

    if (!checkProject(req, res, projectId)) return;
    if (!name?.trim() || !prompt?.trim()) {
      res.status(400).json({ error: 'Schedule name and prompt are required.' });
      return;
    }

    const computedNext =
      nextRunAt && !Number.isNaN(Date.parse(nextRunAt))
        ? new Date(nextRunAt).toISOString()
        : computeNextRunAt(scheduleType, cronOrInterval, new Date()) || new Date(Date.now() + 60_000).toISOString();

    const schedule = db.createScheduledTask({
      projectId,
      name: name.trim(),
      prompt: prompt.trim(),
      agentId,
      workflowId,
      executionMode,
      scheduleType,
      cronOrInterval,
      timezone,
      nextRunAt: computedNext,
      status: 'active',
      createdBy: req.user!.id,
    });
    res.status(201).json({ schedule });
  });

  router.patch('/schedules/:id', (req, res) => {
    const { status } = req.body as { status?: 'active' | 'paused' | 'disabled' };
    if (!status || !['active', 'paused', 'disabled'].includes(status)) {
      res.status(400).json({ error: 'Invalid status.' });
      return;
    }
    const updated = db.updateScheduledTask(req.params.id, { status });
    if (!updated) {
      res.status(404).json({ error: 'Schedule not found.' });
      return;
    }
    res.json({ schedule: updated });
  });

  router.post('/schedules/:id/run-now', aiRateLimit, async (req, res) => {
    const all = db.listScheduledTasks();
    const target = all.find((s) => s.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Schedule not found.' });
      return;
    }
    await worker.executeSchedule(target);
    res.json({ ok: true, schedules: db.listScheduledTasks(target.projectId) });
  });

  router.delete('/schedules/:id', (req, res) => {
    res.json({ ok: db.deleteScheduledTask(req.params.id) });
  });

  router.post('/notifications/:id/read', (req, res) => {
    db.markNotificationRead(req.params.id);
    res.json({ ok: true });
  });

  // =========================================================================
  // ANALYTICS, ADMIN HEALTH & FEATURE STATUS
  // =========================================================================
  router.get('/analytics', (_req, res) => {
    const gemini = providerRegistry.get('google-gemini');
    res.json({
      analytics: db.getAnalytics({
        workerRunning: worker.isRunning(),
        workerTickCount: worker.tickCount,
        lastWorkerTickAt: worker.lastTickAt,
        freeOnlyEnforced: workspaceStore.state.aiUsageMode === 'FREE_ONLY',
        geminiConfigured: gemini.isConfigured(),
      }),
    });
  });

  return { router, worker, db, memory, tools, executor, taskEngine, workflowEngine };
}
