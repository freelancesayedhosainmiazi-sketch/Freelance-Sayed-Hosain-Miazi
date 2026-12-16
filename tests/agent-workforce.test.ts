import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { providerRegistry } from '../server/providers/geminiProvider.ts';
import { QuotexDatabase } from '../server/quotex/db.ts';
import type { WorkspaceUser } from '../server/types.ts';
import { AgentExecutor, type CustomLLMCaller } from '../server/agents/agentExecutor.ts';
import { AgentWorkforceDatabase } from '../server/agents/db.ts';
import { AgentMemoryService, PathTraversalError, ProjectAccessDeniedError } from '../server/agents/memoryService.ts';
import { AgentSchedulerWorker, computeNextRunAt } from '../server/agents/scheduler.ts';
import { AgentTaskEngine } from '../server/agents/taskEngine.ts';
import { AgentToolGateway, ToolSecurityError, validatePublicHttpUrl } from '../server/agents/toolGateway.ts';
import { WorkflowExecutionEngine } from '../server/agents/workflowEngine.ts';

const testAdmin: WorkspaceUser = {
  id: 'usr-admin-1',
  name: 'OSBD Owner',
  email: 'owner@osbd.local',
  role: 'Super Admin',
  title: 'Founder',
  active: true,
  createdAt: new Date().toISOString(),
  lastActiveAt: new Date().toISOString(),
};

const testMember: WorkspaceUser = {
  id: 'usr-member-2',
  name: 'Team Analyst',
  email: 'analyst@osbd.local',
  role: 'Team Member',
  title: 'Analyst',
  active: true,
  createdAt: new Date().toISOString(),
  lastActiveAt: new Date().toISOString(),
};

function createTestHarness() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'osbd-agents-test-'));
  const db = new AgentWorkforceDatabase(':memory:', tmpRoot);
  const quotexDb = new QuotexDatabase(':memory:');
  const memory = new AgentMemoryService(db);
  const tools = new AgentToolGateway({
    db,
    memory,
    providerRegistry,
    quotexDb,
    getUsageMode: () => 'FREE_ONLY',
  });

  const mockLlm: CustomLLMCaller = async (params) => {
    if (params.jsonSchema && params.prompt.includes('deterministic multi-agent execution plan')) {
      return {
        text: JSON.stringify({
          goalSummary: 'Execute multi-agent research and export deliverable',
          complexity: 'medium',
          estimatedDurationSec: 25,
          estimatedTokens: 1800,
          steps: [
            {
              key: 's1',
              title: 'Inspect project data',
              description: 'Analyze uploaded project dataset',
              agentId: 'agent-data',
              toolName: 'data_analysis',
              dependsOn: [],
              requiresApproval: false,
            },
            {
              key: 's2',
              title: 'Compile Markdown report',
              description: 'Export structured summary into project files',
              agentId: 'agent-document',
              toolName: 'workspace_file_export',
              dependsOn: ['s1'],
              requiresApproval: false,
            },
          ],
        }),
        sources: [],
        inputTokens: 120,
        outputTokens: 160,
        latencyMs: 12,
      };
    }
    if (params.jsonSchema && params.prompt.includes('Verify whether this multi-agent output')) {
      return {
        text: JSON.stringify({
          passed: true,
          verdictNote: 'Verified empirical outputs match user prompt.',
          criticalIssue: '',
        }),
        sources: [],
        inputTokens: 60,
        outputTokens: 40,
        latencyMs: 8,
      };
    }
    return {
      text: `Completed structured analysis for prompt snippet: ${params.prompt.slice(0, 80)}`,
      sources: [],
      inputTokens: 90,
      outputTokens: 110,
      latencyMs: 10,
    };
  };

  const executor = new AgentExecutor({
    db,
    memory,
    tools,
    providerRegistry,
    getUsageMode: () => 'FREE_ONLY',
    customLlmCaller: mockLlm,
  });

  const taskEngine = new AgentTaskEngine({ db, executor });
  const workflowEngine = new WorkflowExecutionEngine({ db, executor, tools });
  const scheduler = new AgentSchedulerWorker({
    db,
    taskEngine,
    workflowEngine,
    resolveUser: () => testAdmin,
  });

  return { db, quotexDb, memory, tools, executor, taskEngine, workflowEngine, scheduler, tmpRoot };
}

test('1. Seeded Master Agent + 10 Specialized Agents + Registered Tools exist', () => {
  const { db, tmpRoot } = createTestHarness();
  try {
    const agents = db.listAgents();
    assert.equal(agents.length, 11);
    assert.ok(agents.some((a) => a.isMaster && a.id === 'agent-master'));
    assert.ok(agents.some((a) => a.id === 'agent-trading-research'));

    const tools = db.listTools();
    assert.ok(tools.length >= 12);
    assert.equal(db.getTool('image_generation_paid')?.freeOnlyAllowed, false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('2. Multi-step Task Planning, Execution, Deliverable Export & Empirical QA', async () => {
  const { db, memory, taskEngine, tmpRoot } = createTestHarness();
  try {
    memory.uploadFile({
      projectId: 'proj-default-osbd',
      filename: 'sales.csv',
      mimeType: 'text/csv',
      contentTextOrBase64: 'region,revenue\nUS,1200\nEU,1800\nAPAC,900\n',
      createdBy: testAdmin.id,
    });

    const { task, steps } = await taskEngine.createAndPlanTask({
      projectId: 'proj-default-osbd',
      user: testAdmin,
      prompt: 'Analyze sales.csv and export a summary report.',
      executionMode: 'AUTONOMOUS',
      autoExecute: true,
    });

    assert.equal(task.status, 'Completed');
    assert.equal(task.progressPct, 100);
    assert.equal(steps.length, 2);
    assert.ok(task.qaReview?.passed);
    assert.ok(task.finalArtifacts.some((a) => a.type === 'workspace_file'));

    const docs = db.listKnowledgeDocuments('proj-default-osbd');
    assert.ok(docs.length >= 2);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('3. Agent-to-Agent Delegation enforces depth, duplicate, and allowlist guards', async () => {
  const { db, executor, tmpRoot } = createTestHarness();
  try {
    const task = db.createTask({
      projectId: 'proj-default-osbd',
      userId: testAdmin.id,
      title: 'Delegation test',
      prompt: 'Test delegation',
      executionMode: 'AUTONOMOUS',
      status: 'Running',
      assignedAgentId: 'agent-master',
    });
    const master = db.getAgent('agent-master')!;

    const okOut = await executor.delegateToSpecialist({
      taskId: task.id,
      parentStepId: null,
      projectId: 'proj-default-osbd',
      fromAgent: master,
      toAgentId: 'agent-data',
      depth: 1,
      goal: 'Compute summary stats',
      instructions: 'Inspect workspace',
      expectedOutput: 'Markdown summary',
      upstreamContext: '',
      user: testAdmin,
    });
    assert.equal(okOut.status, 'completed');

    // Duplicate identical delegation blocked
    await assert.rejects(
      () =>
        executor.delegateToSpecialist({
          taskId: task.id,
          parentStepId: null,
          projectId: 'proj-default-osbd',
          fromAgent: master,
          toAgentId: 'agent-data',
          depth: 1,
          goal: 'Compute summary stats',
          instructions: 'Inspect workspace',
          expectedOutput: 'Markdown summary',
          upstreamContext: '',
          user: testAdmin,
        }),
      /Duplicate delegation blocked/
    );

    // Depth > 3 blocked
    await assert.rejects(
      () =>
        executor.delegateToSpecialist({
          taskId: task.id,
          parentStepId: null,
          projectId: 'proj-default-osbd',
          fromAgent: master,
          toAgentId: 'agent-qa',
          depth: 4,
          goal: 'Deep review',
          instructions: 'Inspect',
          expectedOutput: 'Report',
          upstreamContext: '',
          user: testAdmin,
        }),
      /max delegation depth/
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('4. Checkpoint Pause/Resume recovery and Human Approval enforcement', async () => {
  const { db, taskEngine, tmpRoot } = createTestHarness();
  try {
    const created = db.createTask({
      projectId: 'proj-default-osbd',
      userId: testAdmin.id,
      title: 'Approval gated publish',
      prompt: 'Export file and trigger gated approval step',
      executionMode: 'SUPERVISED_AGENT',
      status: 'Queued',
      assignedAgentId: 'agent-master',
    });

    db.replaceTaskSteps(created.id, {
      goalSummary: 'Two step plan',
      complexity: 'low',
      estimatedDurationSec: 10,
      estimatedTokens: 500,
      steps: [
        {
          key: 's1',
          title: 'Safe prep step',
          description: 'Run safe list',
          agentId: 'agent-document',
          toolName: 'workspace_file_list',
          dependsOn: [],
          requiresApproval: false,
        },
        {
          key: 's2',
          title: 'Human gated step',
          description: 'Requires operator approval',
          agentId: 'agent-master',
          toolName: 'llm_reasoning',
          dependsOn: ['s1'],
          requiresApproval: true,
        },
      ],
    });

    const firstPass = await taskEngine.executeTask(created.id, testAdmin);
    assert.equal(firstPass.status, 'Pending Approval');
    const pending = db.listApprovals('pending').find((a) => a.taskId === created.id);
    assert.ok(pending);

    // Approve exact request and resume
    const decided = db.decideApproval(pending!.id, 'approved', testAdmin.id, testAdmin.name, 'Verified');
    assert.equal(decided?.status, 'approved');

    // Cannot decide twice
    assert.throws(() =>
      db.decideApproval(pending!.id, 'rejected', testAdmin.id, testAdmin.name)
    );

    const resumed = await taskEngine.resumeOrRetryTask(created.id, testAdmin, pending!.id);
    assert.equal(resumed.status, 'Completed');
    assert.ok(db.listCheckpoints(created.id).length >= 2);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('5. Tool Gateway blocks paid tools, unauthorized agent tools, and SSRF targets', async () => {
  const { db, tools, tmpRoot } = createTestHarness();
  try {
    const qaAgent = db.getAgent('agent-qa')!;
    const imgAgent = db.getAgent('agent-image')!;

    // Unauthorized tool for QA agent
    await assert.rejects(
      () =>
        tools.executeRegisteredTool('coding_studio_assist', { prompt: 'hi' }, {
          taskId: 't-sec-1',
          stepId: null,
          projectId: 'proj-default-osbd',
          user: testAdmin,
          agent: qaAgent,
        }),
      ToolSecurityError
    );

    // FREE_ONLY blocks paid image tool
    await assert.rejects(
      () =>
        tools.executeRegisteredTool('image_generation_paid', { prompt: 'logo' }, {
          taskId: 't-sec-2',
          stepId: null,
          projectId: 'proj-default-osbd',
          user: testAdmin,
          agent: imgAgent,
        }),
      /FREE_ONLY Cost Protection/
    );

    // SSRF guard blocks localhost & metadata IP
    await assert.rejects(() => validatePublicHttpUrl('http://127.0.0.1:3000/api/health'), /SSRF blocked/);
    await assert.rejects(() => validatePublicHttpUrl('http://169.254.169.254/latest/meta-data'), /SSRF blocked/);
    await assert.rejects(() => validatePublicHttpUrl('file:///etc/passwd'), /Disallowed URL scheme/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('6. Project Memory Isolation, Path Traversal protection & PDF/MD export', () => {
  const { db, memory, tmpRoot } = createTestHarness();
  try {
    const privateProj = db.createProject('Secret Client Project', 'Private', testAdmin.id, testAdmin.name);
    memory.saveMemory({
      projectId: privateProj.id,
      category: 'business_knowledge',
      title: 'Confidential Strategy',
      content: 'Private token X',
      createdBy: testAdmin.id,
    });

    // Non-member team member is strictly blocked from accessing private project
    assert.throws(
      () => memory.assertProjectAccess(privateProj.id, testMember.id, testMember.name, false),
      ProjectAccessDeniedError
    );

    // Search inside default project cannot leak private project memory
    const leaked = memory.searchProjectKnowledge('proj-default-osbd', 'Confidential');
    assert.equal(leaked.memories.length, 0);

    // Path traversal sanitized inside project boundary
    const safePath = memory.resolveProjectFilePath(privateProj.id, '../../etc/passwd');
    assert.ok(safePath.startsWith(path.resolve(db.workspaceRoot, privateProj.id) + path.sep));

    // Export real PDF deliverable
    const pdfDoc = memory.exportDeliverableFile({
      projectId: privateProj.id,
      filename: 'client-brief',
      format: 'pdf',
      content: 'OSBD Client Executive Summary\n\nVerified metrics.',
      createdBy: testAdmin.id,
    });
    assert.equal(pdfDoc.mimeType, 'application/pdf');
    assert.ok(pdfDoc.sizeBytes > 200);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('7. Workflow DAG Conditional Branching + Scheduler execution + Quotex Research read-only query', async () => {
  const { db, tools, workflowEngine, scheduler, tmpRoot } = createTestHarness();
  try {
    // Test Workflow Template 2 (Conditional -> Approval)
    const exec = await workflowEngine.executeWorkflow({
      workflowId: 'wf-template-data-approval',
      projectId: 'proj-default-osbd',
      user: testAdmin,
      initialInput: { prompt: 'Audit dataset health' },
    });
    assert.equal(exec.status, 'Pending Approval');

    // Test next-run calculation & scheduler tick execution
    const nextDaily = computeNextRunAt('daily', '', new Date('2026-01-01T00:00:00Z'));
    assert.equal(nextDaily, '2026-01-02T00:00:00.000Z');
    assert.equal(computeNextRunAt('one-time', '', new Date('2026-01-01T00:00:00Z')), null);

    const sched = db.createScheduledTask({
      projectId: 'proj-default-osbd',
      name: 'Due One-Time Job',
      prompt: 'Inspect Quotex stream counts',
      agentId: 'agent-trading-research',
      workflowId: null,
      executionMode: 'AUTONOMOUS',
      scheduleType: 'one-time',
      cronOrInterval: '',
      timezone: 'UTC',
      nextRunAt: new Date(Date.now() - 10_000).toISOString(),
      status: 'active',
      createdBy: testAdmin.id,
    });

    const tickRes = await scheduler.tick(new Date());
    assert.equal(tickRes.processed, 1);
    const updatedSched = db.listScheduledTasks('proj-default-osbd').find((s) => s.id === sched.id);
    assert.equal(updatedSched?.status, 'disabled');
    assert.equal(updatedSched?.runCount, 1);

    // Quotex educational query tool works read-only
    const tradingAgent = db.getAgent('agent-trading-research')!;
    const qRes = await tools.executeRegisteredTool('quotex_research_query', { symbol: 'EUR/USD' }, {
      taskId: 't-q-1',
      stepId: null,
      projectId: 'proj-default-osbd',
      user: testAdmin,
      agent: tradingAgent,
    });
    assert.equal(qRes.output.educationalScopeOnly, true);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
