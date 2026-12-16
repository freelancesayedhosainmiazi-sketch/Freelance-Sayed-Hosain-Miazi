import type {
  WorkflowExecutionRecord,
  WorkflowNodeRecord,
} from '../../src/lib/agentTypes.ts';
import type { WorkspaceUser } from '../types.ts';
import type { AgentExecutor } from './agentExecutor.ts';
import type { AgentWorkforceDatabase } from './db.ts';
import { ApprovalRequiredError, type AgentToolGateway } from './toolGateway.ts';

export class WorkflowExecutionEngine {
  constructor(
    private readonly deps: {
      db: AgentWorkforceDatabase;
      executor: AgentExecutor;
      tools: AgentToolGateway;
    }
  ) {}

  async executeWorkflow(params: {
    workflowId: string;
    projectId: string;
    user: WorkspaceUser;
    initialInput?: Record<string, unknown>;
    existingExecutionId?: string;
    approvedApprovalId?: string;
  }): Promise<WorkflowExecutionRecord> {
    const wf = this.deps.db.getWorkflow(params.workflowId);
    if (!wf) throw new Error(`Workflow "${params.workflowId}" not found.`);
    const nodes = wf.nodes || [];
    const edges = wf.edges || [];
    if (nodes.length === 0) throw new Error('Workflow has no nodes to execute.');

    let exec = params.existingExecutionId
      ? this.deps.db.getWorkflowExecution(params.existingExecutionId)
      : null;

    if (!exec) {
      // Create a linked tracking task so workflow runs appear cleanly in Task Manager & Analytics
      const linkedTask = this.deps.db.createTask({
        projectId: params.projectId,
        userId: params.user.id,
        title: `Workflow: ${wf.name}`,
        prompt: String(params.initialInput?.prompt || wf.description || wf.name),
        executionMode: 'SUPERVISED_AGENT',
        status: 'Running',
        priority: 'normal',
        assignedAgentId: 'agent-master',
        workflowId: wf.id,
      });
      exec = this.deps.db.createWorkflowExecution(wf.id, linkedTask.id, params.user.id);
      const initialStates: WorkflowExecutionRecord['nodeStates'] = {};
      for (const n of nodes) initialStates[n.id] = { status: 'pending', attempts: 0 };
      this.deps.db.updateWorkflowExecution(exec.id, {
        nodeStates: initialStates,
        context: { prompt: String(params.initialInput?.prompt || wf.description), outputs: {} },
      });
      exec = this.deps.db.getWorkflowExecution(exec.id)!;
    } else {
      this.deps.db.updateWorkflowExecution(exec.id, { status: 'Running', errorMessage: null });
    }

    const nodeMap = new Map<string, WorkflowNodeRecord>(nodes.map((n) => [n.id, n]));
    const nodeStates = { ...exec.nodeStates };
    const ctx = { ...exec.context };
    const outputs = ((ctx.outputs as Record<string, string>) || {});

    const MAX_VISITS = nodes.length * 3 + 5;
    let visits = 0;

    while (visits < MAX_VISITS) {
      visits++;
      const readyNodes = nodes.filter((n) => {
        const st = nodeStates[n.id]?.status || 'pending';
        if (st !== 'pending' && st !== 'awaiting_approval') return false;
        const incoming = edges.filter((e) => e.targetNodeId === n.id);
        if (incoming.length === 0) return true;
        // A node is ready when at least one incoming edge is from a completed/matching conditional node
        // and no incoming non-conditional predecessor is still pending/running
        const anyActiveIncoming = incoming.some((e) => {
          const srcState = nodeStates[e.sourceNodeId]?.status;
          if (srcState !== 'completed') return false;
          if (e.conditionExpr) {
            const condResult = String(outputs[`__cond_${e.sourceNodeId}`] ?? 'true');
            return e.conditionExpr.toLowerCase() === condResult.toLowerCase();
          }
          return true;
        });
        const unresolvedIncoming = incoming.some((e) => {
          const srcState = nodeStates[e.sourceNodeId]?.status;
          return srcState === 'pending' || srcState === 'running' || srcState === 'awaiting_approval';
        });
        return anyActiveIncoming && !unresolvedIncoming;
      });

      if (readyNodes.length === 0) break;

      // Execute ready nodes (supports parallel branches cleanly with Promise.all)
      try {
        await Promise.all(
          readyNodes.map(async (node) => {
            const started = Date.now();
            nodeStates[node.id] = {
              ...(nodeStates[node.id] || {}),
              status: 'running',
              attempts: (nodeStates[node.id]?.attempts || 0) + 1,
            };
            this.deps.db.updateWorkflowExecution(exec!.id, {
              currentNodeId: node.id,
              nodeStates,
            });

            const summary = await this.executeSingleNode(node, {
              execId: exec!.id,
              taskId: exec!.taskId || exec!.id,
              projectId: params.projectId,
              user: params.user,
              prompt: String(ctx.prompt || wf.description),
              outputs,
              approvedApprovalId: params.approvedApprovalId,
            });

            outputs[node.id] = summary;
            nodeStates[node.id] = {
              status: 'completed',
              outputSummary: summary.slice(0, 600),
              durationMs: Date.now() - started,
              attempts: nodeStates[node.id].attempts,
            };
          })
        );

        // Mark unchosen conditional target nodes as skipped
        for (const e of edges) {
          if (e.conditionExpr && nodeStates[e.sourceNodeId]?.status === 'completed') {
            const condResult = String(outputs[`__cond_${e.sourceNodeId}`] ?? 'true');
            if (e.conditionExpr.toLowerCase() !== condResult.toLowerCase() && nodeStates[e.targetNodeId]?.status === 'pending') {
              nodeStates[e.targetNodeId] = { status: 'skipped', outputSummary: `Branch not taken (${e.conditionLabel || e.conditionExpr})` };
            }
          }
        }

        ctx.outputs = outputs;
        this.deps.db.updateWorkflowExecution(exec.id, { nodeStates, context: ctx });
      } catch (err) {
        if (err instanceof ApprovalRequiredError) {
          const pausedNode = readyNodes[0];
          if (pausedNode) {
            nodeStates[pausedNode.id] = { status: 'awaiting_approval', error: err.message };
          }
          this.deps.db.updateWorkflowExecution(exec.id, {
            status: 'Pending Approval',
            nodeStates,
            context: { ...ctx, outputs },
          });
          if (exec.taskId) {
            this.deps.db.updateTask(exec.taskId, { status: 'Pending Approval' });
          }
          return this.deps.db.getWorkflowExecution(exec.id)!;
        }

        const msg = err instanceof Error ? err.message : String(err);
        for (const rn of readyNodes) {
          if (nodeStates[rn.id]?.status === 'running') {
            nodeStates[rn.id] = { status: 'failed', error: msg, attempts: nodeStates[rn.id]?.attempts || 1 };
          }
        }
        this.deps.db.updateWorkflowExecution(exec.id, {
          status: 'Failed',
          errorMessage: msg,
          nodeStates,
          context: { ...ctx, outputs },
          completedAt: new Date().toISOString(),
        });
        if (exec.taskId) {
          this.deps.db.updateTask(exec.taskId, { status: 'Failed', errorMessage: msg });
        }
        return this.deps.db.getWorkflowExecution(exec.id)!;
      }
    }

    // Complete workflow execution cleanly
    const completedAt = new Date().toISOString();
    const combinedReport = nodes
      .filter((n) => nodeStates[n.id]?.status === 'completed' && outputs[n.id])
      .map((n) => `### ${n.label} (${n.nodeType})\n${outputs[n.id]}`)
      .join('\n\n');

    this.deps.db.updateWorkflowExecution(exec.id, {
      status: 'Completed',
      currentNodeId: null,
      nodeStates,
      context: { ...ctx, outputs },
      completedAt,
    });
    if (exec.taskId) {
      this.deps.db.updateTask(exec.taskId, {
        status: 'Completed',
        progressPct: 100,
        resultMarkdown: combinedReport || 'Workflow finished.',
        completedAt,
      });
    }
    void nodeMap;
    return this.deps.db.getWorkflowExecution(exec.id)!;
  }

  private async executeSingleNode(
    node: WorkflowNodeRecord,
    ctx: {
      execId: string;
      taskId: string;
      projectId: string;
      user: WorkspaceUser;
      prompt: string;
      outputs: Record<string, string>;
      approvedApprovalId?: string;
    }
  ): Promise<string> {
    const upstream = Object.entries(ctx.outputs)
      .filter(([k]) => !k.startsWith('__'))
      .map(([, v]) => v)
      .join('\n\n');

    const masterAgent = this.deps.db.getAgent('agent-master')!;
    const assignedAgent = (node.agentId && this.deps.db.getAgent(node.agentId)) || masterAgent;

    switch (node.nodeType) {
      case 'Start':
        return `Workflow started: ${ctx.prompt}`;
      case 'End':
        return 'Workflow execution reached terminal End node.';
      case 'Delay': {
        const ms = Math.min(2000, Math.max(50, Number(node.config.delayMs || 150)));
        await new Promise((r) => setTimeout(r, ms));
        return `Delayed ${ms}ms safely.`;
      }
      case 'Conditional': {
        const expr = String(node.config.condition || 'hasOutput');
        let result = true;
        if (expr === 'hasOutput') {
          result = upstream.trim().length > 0 && !upstream.toLowerCase().includes('"rowcount":0');
        } else if (expr === 'alwaysFalse') {
          result = false;
        }
        ctx.outputs[`__cond_${node.id}`] = result ? 'true' : 'false';
        return `Conditional evaluated (${expr}) => ${result}`;
      }
      case 'Approval': {
        let valid = false;
        if (ctx.approvedApprovalId) {
          const appr = this.deps.db.getApprovalRequest(ctx.approvedApprovalId);
          if (appr && appr.status === 'approved' && appr.workflowExecutionId === ctx.execId) {
            valid = true;
          }
        }
        if (!valid) {
          const appr = this.deps.db.createApprovalRequest({
            taskId: ctx.taskId,
            workflowExecutionId: ctx.execId,
            requestedByAgentId: assignedAgent.id,
            actionType: 'workflow_approval_node',
            actionTitle: node.label,
            exactParameters: { workflowExecutionId: ctx.execId, nodeId: node.id, label: node.label },
            expectedImpact: String(node.config.impact || 'Approve continuation of workflow execution.'),
            riskLevel: 'external',
          });
          throw new ApprovalRequiredError(`Workflow paused at Approval node "${node.label}"`, appr.id);
        }
        return `Approved by human operator (${ctx.approvedApprovalId}).`;
      }
      case 'File Input': {
        const res = await this.deps.tools.executeRegisteredTool('workspace_file_list', {}, {
          taskId: ctx.taskId,
          stepId: node.id,
          projectId: ctx.projectId,
          user: ctx.user,
          agent: assignedAgent,
        });
        return JSON.stringify(res.output, null, 2);
      }
      case 'Data Analysis': {
        const res = await this.deps.tools.executeRegisteredTool('data_analysis', {}, {
          taskId: ctx.taskId,
          stepId: node.id,
          projectId: ctx.projectId,
          user: ctx.user,
          agent: assignedAgent,
        });
        return JSON.stringify(res.output, null, 2);
      }
      case 'Browser Search':
      case 'Research': {
        const out = await this.deps.executor.executeAgentStep({
          taskId: ctx.taskId,
          stepId: node.id,
          projectId: ctx.projectId,
          agent: this.deps.db.getAgent('agent-research') || assignedAgent,
          instruction: String(node.config.instruction || ctx.prompt),
          toolName: 'web_search_grounded',
          upstreamContext: upstream,
          user: ctx.user,
        });
        return out.markdown;
      }
      case 'Document Generation': {
        const res = await this.deps.tools.executeRegisteredTool(
          'workspace_file_export',
          {
            filename: `${node.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
            format: String(node.config.format || 'md'),
            content: upstream || ctx.prompt,
          },
          {
            taskId: ctx.taskId,
            stepId: node.id,
            projectId: ctx.projectId,
            user: ctx.user,
            agent: this.deps.db.getAgent('agent-document') || assignedAgent,
          }
        );
        return `Exported deliverable: ${JSON.stringify(res.output)}`;
      }
      case 'Image Generation': {
        const res = await this.deps.tools.executeRegisteredTool(
          'image_generation_paid',
          { prompt: ctx.prompt },
          {
            taskId: ctx.taskId,
            stepId: node.id,
            projectId: ctx.projectId,
            user: ctx.user,
            agent: this.deps.db.getAgent('agent-image') || assignedAgent,
          }
        );
        return JSON.stringify(res.output);
      }
      case 'Quality Review': {
        const qa = await this.deps.executor.runQAReview({
          taskId: ctx.taskId,
          prompt: ctx.prompt,
          outputsText: upstream,
          sourcesCount: 0,
          hasErrors: false,
          usedTradingAgent: false,
          user: ctx.user,
        });
        return `QA Review (${qa.checksPassed}/${qa.checksRun} checks passed): ${qa.verdictNote}`;
      }
      case 'Agent':
      case 'AI Prompt':
      default: {
        const out = await this.deps.executor.executeAgentStep({
          taskId: ctx.taskId,
          stepId: node.id,
          projectId: ctx.projectId,
          agent: assignedAgent,
          instruction: String(node.config.instruction || node.config.focus || ctx.prompt),
          toolName: 'llm_reasoning',
          upstreamContext: upstream,
          user: ctx.user,
        });
        return out.markdown;
      }
    }
  }
}
