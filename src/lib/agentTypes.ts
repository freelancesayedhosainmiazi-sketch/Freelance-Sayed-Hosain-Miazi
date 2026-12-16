export type ExecutionMode = 'ASSISTANT' | 'SUPERVISED_AGENT' | 'AUTONOMOUS';

export type AgentTaskStatus =
  | 'Draft'
  | 'Planning'
  | 'Pending Approval'
  | 'Queued'
  | 'Running'
  | 'Paused'
  | 'Waiting for Input'
  | 'Completed'
  | 'Failed'
  | 'Cancelled';

export type WorkflowNodeType =
  | 'Start'
  | 'Agent'
  | 'AI Prompt'
  | 'Research'
  | 'Browser Search'
  | 'File Input'
  | 'Data Analysis'
  | 'Conditional'
  | 'Approval'
  | 'Delay'
  | 'Document Generation'
  | 'Image Generation'
  | 'Quality Review'
  | 'End';

export type MemoryCategory =
  | 'user_preferences'
  | 'project_memory'
  | 'business_knowledge'
  | 'agent_instructions'
  | 'previous_task_context'
  | 'uploaded_knowledge'
  | 'workflow_memory';

export type ToolRiskLevel = 'read' | 'write' | 'external' | 'destructive';

export type ScheduleType = 'one-time' | 'daily' | 'weekly' | 'monthly' | 'custom';

export interface AgentProfile {
  id: string;
  name: string;
  slug: string;
  isMaster: boolean;
  role: string;
  goal: string;
  backstory: string;
  systemPrompt: string;
  allowedTools: string[];
  allowedAgents: string[];
  modelProvider: string;
  modelName: string;
  temperature: number;
  maxTokens: number;
  executionTimeoutSec: number;
  maxRetries: number;
  memoryScope: 'project' | 'global';
  requireApproval: boolean;
  active: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
  stats?: {
    totalTasks: number;
    completedTasks: number;
    failedTasks: number;
    avgLatencyMs: number;
    totalTokens: number;
  };
}

export interface AgentVersionRecord {
  id: string;
  agentId: string;
  version: number;
  snapshot: Record<string, unknown>;
  changedBy: string;
  changeNote: string;
  createdAt: string;
}

export interface ProjectWorkspace {
  id: string;
  name: string;
  description: string;
  ownerId: string;
  workspaceDir: string;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  memberCount?: number;
  taskCount?: number;
}

export interface ProjectMember {
  projectId: string;
  userId: string;
  userName?: string;
  role: 'owner' | 'editor' | 'viewer';
  addedAt: string;
}

export interface ProjectMemoryEntry {
  id: string;
  projectId: string;
  category: MemoryCategory;
  title: string;
  content: string;
  metadata: Record<string, unknown>;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeCollection {
  id: string;
  projectId: string;
  name: string;
  description: string;
  createdBy: string;
  createdAt: string;
  documentCount?: number;
}

export interface KnowledgeDocument {
  id: string;
  collectionId: string;
  projectId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  filePath: string;
  extractedText: string;
  chunkCount: number;
  status: 'indexed' | 'stored' | 'error';
  createdBy: string;
  createdAt: string;
}

export interface ToolRegistryEntry {
  id: string;
  name: string;
  category: 'research' | 'code' | 'data' | 'files' | 'qa' | 'trading_research' | 'media' | 'external';
  description: string;
  riskLevel: ToolRiskLevel;
  requiresApproval: boolean;
  enabled: boolean;
  freeOnlyAllowed: boolean;
  configStatus: 'connected' | 'not_configured' | 'blocked_free_only';
  rateLimitPerMin: number;
  timeoutMs: number;
  schema: Record<string, unknown>;
}

export interface ToolExecutionRecord {
  id: string;
  taskId: string;
  stepId: string | null;
  agentId: string;
  toolId: string;
  userId: string;
  input: Record<string, unknown>;
  output: Record<string, unknown> | null;
  status: 'success' | 'denied' | 'blocked' | 'error' | 'awaiting_approval';
  errorMessage: string | null;
  durationMs: number;
  createdAt: string;
}

export interface TaskStepRecord {
  id: string;
  taskId: string;
  stepOrder: number;
  title: string;
  description: string;
  assignedAgentId: string;
  toolName: string;
  input: Record<string, unknown>;
  output: Record<string, unknown> | null;
  status: AgentTaskStatus;
  requiresApproval: boolean;
  attemptCount: number;
  maxRetries: number;
  errorMessage: string | null;
  startedAt: string | null;
  completedAt: string | null;
}

export interface TaskDependencyRecord {
  taskId: string;
  stepId: string;
  dependsOnStepId: string;
}

export interface TaskCheckpointRecord {
  id: string;
  taskId: string;
  stepId: string | null;
  state: Record<string, unknown>;
  contextSnapshot: Record<string, unknown>;
  resumable: boolean;
  createdAt: string;
}

export interface AgentDelegationRecord {
  id: string;
  taskId: string;
  parentStepId: string | null;
  fromAgentId: string;
  toAgentId: string;
  depth: number;
  goal: string;
  instructions: string;
  expectedOutput: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'blocked';
  resultSummary: string | null;
  durationMs: number;
  createdAt: string;
}

export interface AgentCommunicationRecord {
  id: string;
  taskId: string;
  fromAgentId: string;
  toAgentId: string;
  messageType: 'task_assignment' | 'handoff' | 'review_request' | 'review_feedback' | 'status_update';
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface QAReviewSummary {
  passed: boolean;
  checksRun: number;
  checksPassed: number;
  issues: Array<{ severity: 'critical' | 'warning' | 'info'; message: string }>;
  verdictNote: string;
  reviewedAt: string;
}

export interface AgentTaskPlan {
  goalSummary: string;
  complexity: 'low' | 'medium' | 'high';
  estimatedDurationSec: number;
  estimatedTokens: number;
  steps: Array<{
    key: string;
    title: string;
    description: string;
    agentId: string;
    toolName: string;
    dependsOn: string[];
    requiresApproval: boolean;
    approvalReason?: string;
  }>;
}

export interface AgentTaskRecord {
  id: string;
  projectId: string;
  userId: string;
  title: string;
  prompt: string;
  executionMode: ExecutionMode;
  status: AgentTaskStatus;
  priority: 'low' | 'normal' | 'high';
  assignedAgentId: string;
  workflowId: string | null;
  plan: AgentTaskPlan | null;
  progressPct: number;
  errorMessage: string | null;
  retryCount: number;
  maxRetries: number;
  resultMarkdown: string | null;
  finalArtifacts: Array<{ type: string; title: string; refId?: string; url?: string }>;
  qaReview: QAReviewSummary | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowNodeRecord {
  id: string;
  workflowId: string;
  nodeType: WorkflowNodeType;
  label: string;
  agentId: string | null;
  config: Record<string, unknown>;
  posX: number;
  posY: number;
}

export interface WorkflowEdgeRecord {
  id: string;
  workflowId: string;
  sourceNodeId: string;
  targetNodeId: string;
  conditionLabel: string | null;
  conditionExpr: string | null;
}

export interface WorkflowDefinition {
  id: string;
  projectId: string;
  name: string;
  description: string;
  triggerType: 'manual' | 'scheduled' | 'command';
  isTemplate: boolean;
  version: number;
  active: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  nodes?: WorkflowNodeRecord[];
  edges?: WorkflowEdgeRecord[];
}

export interface WorkflowExecutionRecord {
  id: string;
  workflowId: string;
  taskId: string | null;
  triggeredBy: string;
  status: AgentTaskStatus;
  currentNodeId: string | null;
  nodeStates: Record<
    string,
    {
      status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped' | 'awaiting_approval';
      outputSummary?: string;
      error?: string;
      durationMs?: number;
      attempts?: number;
    }
  >;
  context: Record<string, unknown>;
  startedAt: string;
  completedAt: string | null;
  errorMessage: string | null;
}

export interface ApprovalRequestRecord {
  id: string;
  taskId: string | null;
  stepId: string | null;
  workflowExecutionId: string | null;
  requestedByAgentId: string;
  actionType: string;
  actionTitle: string;
  exactParameters: Record<string, unknown>;
  expectedImpact: string;
  riskLevel: ToolRiskLevel;
  status: 'pending' | 'approved' | 'rejected' | 'changes_requested' | 'expired';
  expiresAt: string;
  createdAt: string;
  decision?: {
    decidedByUserId: string;
    decidedByName: string;
    decision: 'approved' | 'rejected' | 'changes_requested';
    note: string;
    decidedAt: string;
  } | null;
}

export interface ScheduledTaskRecord {
  id: string;
  projectId: string;
  name: string;
  prompt: string;
  agentId: string;
  workflowId: string | null;
  executionMode: ExecutionMode;
  scheduleType: ScheduleType;
  cronOrInterval: string;
  timezone: string;
  nextRunAt: string;
  lastRunAt: string | null;
  lastTaskId: string | null;
  status: 'active' | 'paused' | 'disabled';
  runCount: number;
  failureCount: number;
  createdBy: string;
  createdAt: string;
}

export interface AgentNotification {
  id: string;
  userId: string;
  projectId: string | null;
  taskId: string | null;
  severity: 'info' | 'warning' | 'error' | 'success';
  title: string;
  body: string;
  readAt: string | null;
  createdAt: string;
}

export interface AgentSessionRecord {
  id: string;
  projectId: string;
  userId: string;
  title: string;
  executionMode: ExecutionMode;
  agentId: string;
  createdAt: string;
  updatedAt: string;
}

export interface AgentMessageRecord {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant' | 'system';
  agentId: string | null;
  content: string;
  taskId: string | null;
  sources: Array<{ title: string; url: string }>;
  createdAt: string;
}

export interface AgentWorkforceAnalytics {
  totalTasks: number;
  completedTasks: number;
  failedTasks: number;
  pendingApprovals: number;
  activeSchedules: number;
  activeWorkflows: number;
  toolExecutionsCount: number;
  totalTokens: number;
  avgTaskDurationMs: number;
  byStatus: Array<{ status: string; count: number }>;
  byAgent: Array<{
    agentId: string;
    agentName: string;
    totalTasks: number;
    completedTasks: number;
    failedTasks: number;
    avgLatencyMs: number;
    totalTokens: number;
  }>;
  byTool: Array<{
    toolId: string;
    calls: number;
    successCount: number;
    errorCount: number;
    blockedCount: number;
  }>;
  recentAuditLogs: Array<{
    id: string;
    actorName: string;
    action: string;
    targetType: string;
    targetId: string;
    outcome: string;
    createdAt: string;
  }>;
  recentErrors: Array<{
    id: string;
    source: string;
    taskId: string | null;
    agentId: string | null;
    message: string;
    createdAt: string;
  }>;
  systemHealth: {
    databaseConnected: boolean;
    workerRunning: boolean;
    workerTickCount: number;
    lastWorkerTickAt: string | null;
    freeOnlyEnforced: boolean;
    geminiConfigured: boolean;
    featureCapabilities: Array<{
      feature: string;
      status:
        | 'IMPLEMENTED AND TESTED'
        | 'IMPLEMENTED BUT NOT CONFIGURED'
        | 'PARTIALLY IMPLEMENTED'
        | 'NOT IMPLEMENTED';
      detail: string;
    }>;
  };
}
