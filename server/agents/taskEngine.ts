import type {
  AgentTaskPlan,
  AgentTaskRecord,
  ExecutionMode,
  TaskStepRecord,
} from '../../src/lib/agentTypes.ts';
import type { WorkspaceUser } from '../types.ts';
import type { AgentExecutor, StructuredAgentOutput } from './agentExecutor.ts';
import type { AgentWorkforceDatabase } from './db.ts';
import { ApprovalRequiredError } from './toolGateway.ts';

export class AgentTaskEngine {
  constructor(
    private readonly deps: {
      db: AgentWorkforceDatabase;
      executor: AgentExecutor;
    }
  ) {}

  async createAndPlanTask(input: {
    projectId: string;
    user: WorkspaceUser;
    prompt: string;
    executionMode: ExecutionMode;
    preferredAgentId?: string;
    workflowId?: string | null;
    priority?: 'low' | 'normal' | 'high';
    autoExecute?: boolean;
  }): Promise<{ task: AgentTaskRecord; steps: TaskStepRecord[] }> {
    const cleanPrompt = input.prompt.trim();
    const task = this.deps.db.createTask({
      projectId: input.projectId,
      userId: input.user.id,
      title: cleanPrompt.slice(0, 72),
      prompt: cleanPrompt,
      executionMode: input.executionMode,
      status: 'Planning',
      priority: input.priority || 'normal',
      assignedAgentId: input.preferredAgentId || 'agent-master',
      workflowId: input.workflowId || null,
    });

    try {
      const plan = await this.deps.executor.planTaskWithMaster({
        prompt: cleanPrompt,
        projectId: input.projectId,
        preferredAgentId: input.preferredAgentId,
        user: input.user,
      });

      this.deps.db.updateTask(task.id, { plan, status: 'Queued' });
      const { steps } = this.deps.db.replaceTaskSteps(task.id, plan);

      this.deps.db.saveCheckpoint(task.id, null, { phase: 'planned', completedStepIds: [] }, { plan }, true);

      // Record delegation communication from Master Agent to step assignees
      for (const s of steps) {
        if (s.assignedAgentId !== 'agent-master') {
          this.deps.db.recordCommunication({
            taskId: task.id,
            fromAgentId: 'agent-master',
            toAgentId: s.assignedAgentId,
            messageType: 'task_assignment',
            payload: { stepId: s.id, title: s.title, toolName: s.toolName },
          });
        }
      }

      // ASSISTANT mode plans & awaits user confirmation before running mutating multi-step plan unless autoExecute=true
      if (input.executionMode === 'ASSISTANT' && input.autoExecute !== true) {
        const pausedTask = this.deps.db.updateTask(task.id, {
          status: 'Waiting for Input',
          progressPct: 10,
        })!;
        return { task: pausedTask, steps: this.deps.db.listTaskSteps(task.id) };
      }

      if (input.autoExecute !== false) {
        const executed = await this.executeTask(task.id, input.user);
        return { task: executed, steps: this.deps.db.listTaskSteps(task.id) };
      }

      return { task: this.deps.db.getTask(task.id)!, steps };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.deps.db.recordError({
        source: 'TaskEngine.createAndPlanTask',
        taskId: task.id,
        agentId: input.preferredAgentId || 'agent-master',
        userId: input.user.id,
        message: msg,
      });
      const failed = this.deps.db.updateTask(task.id, {
        status: 'Failed',
        errorMessage: msg,
      })!;
      return { task: failed, steps: this.deps.db.listTaskSteps(task.id) };
    }
  }

  async updatePlanAndRun(
    taskId: string,
    plan: AgentTaskPlan,
    user: WorkspaceUser,
    runNow = true
  ): Promise<{ task: AgentTaskRecord; steps: TaskStepRecord[] }> {
    const task = this.deps.db.getTask(taskId);
    if (!task) throw new Error('Task not found.');
    this.deps.db.updateTask(taskId, { plan, status: 'Queued', errorMessage: null });
    const { steps } = this.deps.db.replaceTaskSteps(taskId, plan);
    if (runNow) {
      const updated = await this.executeTask(taskId, user);
      return { task: updated, steps: this.deps.db.listTaskSteps(taskId) };
    }
    return { task: this.deps.db.getTask(taskId)!, steps };
  }

  async executeTask(
    taskId: string,
    user: WorkspaceUser,
    approvedApprovalId?: string
  ): Promise<AgentTaskRecord> {
    let task = this.deps.db.getTask(taskId);
    if (!task) throw new Error('Task not found.');
    if (task.status === 'Cancelled') return task;

    const startedAt = task.startedAt || new Date().toISOString();
    task = this.deps.db.updateTask(taskId, {
      status: 'Running',
      errorMessage: null,
      startedAt,
    })!;

    const steps = this.deps.db.listTaskSteps(taskId);
    const deps = this.deps.db.listTaskDependencies(taskId);
    const completedOutputs = new Map<string, StructuredAgentOutput>();
    const collectedArtifacts: AgentTaskRecord['finalArtifacts'] = [...task.finalArtifacts];
    const allSources: Array<{ title: string; url: string }> = [];
    let anyErrors = false;
    let usedTradingAgent = task.assignedAgentId === 'agent-trading-research';

    // Hydrate already-completed steps when resuming from checkpoint
    for (const s of steps) {
      if (s.status === 'Completed' && s.output) {
        completedOutputs.set(s.id, s.output as unknown as StructuredAgentOutput);
      }
    }

    const MAX_LOOP_GUARD = steps.length * 3 + 4;
    let loopIterations = 0;

    while (loopIterations < MAX_LOOP_GUARD) {
      loopIterations++;
      const latestTask = this.deps.db.getTask(taskId)!;
      if (latestTask.status === 'Paused' || latestTask.status === 'Cancelled') {
        return latestTask;
      }

      const freshSteps = this.deps.db.listTaskSteps(taskId);
      const pendingSteps = freshSteps.filter((s) => s.status === 'Queued' || s.status === 'Pending Approval');
      if (pendingSteps.length === 0) break;

      const doneIds = new Set(freshSteps.filter((s) => s.status === 'Completed').map((s) => s.id));
      const runnable = pendingSteps.filter((s) => {
        const stepDeps = deps.filter((d) => d.stepId === s.id).map((d) => d.dependsOnStepId);
        return stepDeps.every((depId) => doneIds.has(depId));
      });

      if (runnable.length === 0) {
        // Check if blocked by a failed dependency
        const failedStep = freshSteps.find((s) => s.status === 'Failed');
        const msg = failedStep
          ? `Execution stopped because upstream step "${failedStep.title}" failed: ${failedStep.errorMessage || 'Unknown error'}`
          : 'Task dependency cycle or unresolved prerequisite detected.';
        return this.deps.db.updateTask(taskId, {
          status: 'Failed',
          errorMessage: msg,
        })!;
      }

      const step = runnable[0];
      const stepAgent = this.deps.db.getAgent(step.assignedAgentId) || this.deps.db.getAgent('agent-master')!;
      if (stepAgent.id === 'agent-trading-research') usedTradingAgent = true;

      // Approval Gate Enforcement in SUPERVISED_AGENT (and destructive/tool gates in all modes)
      if (step.requiresApproval) {
        let isApprovedForThisStep = false;
        if (approvedApprovalId) {
          const appr = this.deps.db.getApprovalRequest(approvedApprovalId);
          if (appr && appr.status === 'approved' && appr.stepId === step.id) {
            isApprovedForThisStep = true;
          }
        }
        if (!isApprovedForThisStep) {
          const existingPending = this.deps.db
            .listApprovals('pending')
            .find((a) => a.taskId === taskId && a.stepId === step.id);

          const appr =
            existingPending ||
            this.deps.db.createApprovalRequest({
              taskId,
              stepId: step.id,
              requestedByAgentId: stepAgent.id,
              actionType: step.toolName || 'step_execution',
              actionTitle: `Approve Step ${step.stepOrder}: ${step.title}`,
              exactParameters: {
                taskId,
                stepId: step.id,
                agentId: stepAgent.id,
                toolName: step.toolName,
                description: step.description,
              },
              expectedImpact: `Allows ${stepAgent.name} to run "${step.title}" using ${step.toolName}.`,
              riskLevel: step.toolName === 'external_webhook_publish' ? 'destructive' : 'external',
            });

          this.deps.db.updateTaskStep(step.id, { status: 'Pending Approval' });
          this.deps.db.saveCheckpoint(
            taskId,
            step.id,
            { waitingApprovalId: appr.id, completedStepIds: Array.from(doneIds) },
            { partialOutputsCount: completedOutputs.size },
            true
          );
          this.deps.db.createNotification({
            userId: user.id,
            projectId: task.projectId,
            taskId,
            severity: 'warning',
            title: `Approval Required: ${step.title}`,
            body: `Task "${task.title}" is paused awaiting human approval (${appr.id}).`,
          });

          return this.deps.db.updateTask(taskId, {
            status: 'Pending Approval',
            progressPct: Math.round((doneIds.size / Math.max(1, freshSteps.length)) * 100),
          })!;
        }
      }

      // Run step with bounded retry logic
      const stepStart = new Date().toISOString();
      this.deps.db.updateTaskStep(step.id, {
        status: 'Running',
        startedAt: stepStart,
        attemptCount: step.attemptCount + 1,
        errorMessage: null,
      });

      const upstreamText = Array.from(completedOutputs.values())
        .map((o) => `### Agent ${o.agentId}\n${o.markdown}`)
        .join('\n\n---\n\n');

      try {
        const result = await this.deps.executor.executeAgentStep({
          taskId,
          stepId: step.id,
          projectId: task.projectId,
          agent: stepAgent,
          instruction: `${step.title}\n${step.description}\n\nOriginal User Goal: ${task.prompt}`,
          toolName: step.toolName,
          upstreamContext: upstreamText,
          user,
          approvedApprovalId,
        });

        completedOutputs.set(step.id, result);
        for (const ref of result.outputRefs) {
          if (!collectedArtifacts.some((a) => a.refId && a.refId === ref.refId)) {
            collectedArtifacts.push(ref);
          }
        }
        for (const src of result.sources) {
          if (!allSources.some((x) => x.url === src.url)) allSources.push(src);
        }
        if (result.warnings.length > 0) anyErrors = true;

        this.deps.db.updateTaskStep(step.id, {
          status: 'Completed',
          output: result as unknown as Record<string, unknown>,
          completedAt: new Date().toISOString(),
        });

        const completedCount = doneIds.size + 1;
        const pct = Math.min(95, Math.round((completedCount / Math.max(1, freshSteps.length)) * 100));
        this.deps.db.updateTask(taskId, { progressPct: pct });
        this.deps.db.saveCheckpoint(
          taskId,
          step.id,
          { completedStepIds: [...doneIds, step.id], progressPct: pct },
          { lastSummary: result.summary },
          true
        );
      } catch (err) {
        if (err instanceof ApprovalRequiredError) {
          this.deps.db.updateTaskStep(step.id, { status: 'Pending Approval' });
          this.deps.db.saveCheckpoint(
            taskId,
            step.id,
            { waitingApprovalId: err.approvalId, completedStepIds: Array.from(doneIds) },
            {},
            true
          );
          return this.deps.db.updateTask(taskId, {
            status: 'Pending Approval',
            progressPct: Math.round((doneIds.size / Math.max(1, freshSteps.length)) * 100),
          })!;
        }

        const msg = err instanceof Error ? err.message : String(err);
        anyErrors = true;
        const nextAttempts = step.attemptCount + 1;
        this.deps.db.updateTaskStep(step.id, {
          status: 'Failed',
          errorMessage: msg,
          attemptCount: nextAttempts,
          completedAt: new Date().toISOString(),
        });
        this.deps.db.recordError({
          source: 'TaskEngine.stepExecution',
          taskId,
          agentId: stepAgent.id,
          userId: user.id,
          message: msg,
        });
        this.deps.db.createNotification({
          userId: user.id,
          projectId: task.projectId,
          taskId,
          severity: 'error',
          title: `Step Failed: ${step.title}`,
          body: msg,
        });
        return this.deps.db.updateTask(taskId, {
          status: 'Failed',
          errorMessage: msg,
        })!;
      }
    }

    // All steps completed — synthesize final deliverable + QA Review
    const finalSteps = this.deps.db.listTaskSteps(taskId);
    const sections = finalSteps.map((s) => {
      const out = s.output as unknown as StructuredAgentOutput | null;
      return `## ${s.stepOrder}. ${s.title} (${s.assignedAgentId})\n\n${out?.markdown || out?.summary || 'Completed.'}`;
    });

    const citationsBlock =
      allSources.length > 0
        ? `\n\n## Verified Sources\n${allSources.map((s) => `- [${s.title}](${s.url})`).join('\n')}`
        : '';

    const combinedMarkdown = sections.join('\n\n---\n\n') + citationsBlock;

    const qaReview = await this.deps.executor.runQAReview({
      taskId,
      prompt: task.prompt,
      outputsText: combinedMarkdown,
      sourcesCount: allSources.length,
      hasErrors: anyErrors,
      usedTradingAgent,
      user,
    });

    const completedAt = new Date().toISOString();
    const updatedTask = this.deps.db.updateTask(taskId, {
      status: 'Completed',
      progressPct: 100,
      resultMarkdown: combinedMarkdown,
      finalArtifacts: collectedArtifacts,
      qaReview,
      completedAt,
    })!;

    // Persist compact summary into project memory (previous_task_context)
    this.deps.db.upsertProjectMemory({
      projectId: task.projectId,
      category: 'previous_task_context',
      title: `Completed Task: ${task.title}`,
      content: `${combinedMarkdown.slice(0, 900)}`,
      metadata: { taskId: task.id, qaPassed: qaReview.passed },
      createdBy: user.id,
    });

    this.deps.db.createNotification({
      userId: user.id,
      projectId: task.projectId,
      taskId,
      severity: 'success',
      title: `Task Completed: ${task.title}`,
      body: `Completed ${finalSteps.length} step(s). QA checks: ${qaReview.checksPassed}/${qaReview.checksRun} passed.`,
    });

    return updatedTask;
  }

  pauseTask(taskId: string): AgentTaskRecord | null {
    const task = this.deps.db.getTask(taskId);
    if (!task) return null;
    if (task.status === 'Completed' || task.status === 'Cancelled') return task;
    this.deps.db.saveCheckpoint(taskId, null, { pausedAt: new Date().toISOString() }, { statusBefore: task.status }, true);
    return this.deps.db.updateTask(taskId, { status: 'Paused' });
  }

  cancelTask(taskId: string): AgentTaskRecord | null {
    const task = this.deps.db.getTask(taskId);
    if (!task) return null;
    if (task.status === 'Completed') return task;
    return this.deps.db.updateTask(taskId, {
      status: 'Cancelled',
      completedAt: new Date().toISOString(),
    });
  }

  async resumeOrRetryTask(taskId: string, user: WorkspaceUser, approvedApprovalId?: string): Promise<AgentTaskRecord> {
    const task = this.deps.db.getTask(taskId);
    if (!task) throw new Error('Task not found.');
    if (task.status === 'Cancelled') throw new Error('Cancelled tasks cannot be resumed; duplicate the task instead.');

    if (task.status === 'Failed') {
      if (task.retryCount >= task.maxRetries) {
        throw new Error(`Retry limit reached (${task.retryCount}/${task.maxRetries}). Edit or duplicate the task.`);
      }
      this.deps.db.updateTask(taskId, { retryCount: task.retryCount + 1, errorMessage: null });
      const steps = this.deps.db.listTaskSteps(taskId);
      for (const s of steps) {
        if (s.status === 'Failed') {
          this.deps.db.updateTaskStep(s.id, { status: 'Queued', errorMessage: null });
        }
      }
    }

    return this.executeTask(taskId, user, approvedApprovalId);
  }

  duplicateTask(taskId: string, user: WorkspaceUser): AgentTaskRecord {
    const src = this.deps.db.getTask(taskId);
    if (!src) throw new Error('Task not found.');
    const copy = this.deps.db.createTask({
      projectId: src.projectId,
      userId: user.id,
      title: `${src.title} (Copy)`,
      prompt: src.prompt,
      executionMode: src.executionMode,
      status: 'Queued',
      priority: src.priority,
      assignedAgentId: src.assignedAgentId,
      workflowId: src.workflowId,
      plan: src.plan,
    });
    if (src.plan) {
      this.deps.db.replaceTaskSteps(copy.id, src.plan);
    }
    return copy;
  }
}
