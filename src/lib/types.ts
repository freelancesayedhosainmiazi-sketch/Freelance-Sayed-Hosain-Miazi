export type NavSection =
  | 'dashboard'
  | 'agent-mode'
  | 'chat'
  | 'coding'
  | 'image'
  | 'video'
  | 'quotex-lab'
  | 'history'
  | 'usage'
  | 'settings'
  | 'admin-panel'
  | 'admin-free-services'
  | 'admin-team'
  | 'admin-providers'
  | 'admin-analytics';

export type AIUsageMode = 'FREE_ONLY' | 'PAID_ENABLED_BY_ADMIN';

export type UserRole = 'Super Admin' | 'Admin' | 'Team Member';

export interface SafeUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  title: string;
  avatarUrl?: string;
  active: boolean;
  createdAt: string;
  lastActiveAt: string;
}

export interface ProviderHealth {
  providerId: string;
  name: string;
  configured: boolean;
  status: 'Active' | 'Setup Required';
  message: string;
}

export interface AIModelConfig {
  id: string;
  providerId: string;
  displayName: string;
  shortLabel: string;
  description: string;
  modality: 'text' | 'image' | 'video';
  tier: 'free' | 'paid';
  verifiedFree?: boolean;
  enabled: boolean;
  supportsStreaming: boolean;
  supportsSearch: boolean;
  supportsThinking: boolean;
  inputCostPer1M: number;
  outputCostPer1M: number;
  perImageCost?: number;
  perVideoCost?: number;
}

export interface ProviderConfig {
  id: string;
  name: string;
  vendor: string;
  billingTier: 'free' | 'paid';
  active: boolean;
  defaultTextModel: string;
  defaultImageModel: string;
  defaultVideoModel: string;
  monthlyTokenBudget: number;
  monthlyUsdBudget: number;
  dailyRequestLimit: number;
  rateLimitPerMinute: number;
}

export interface FreeServiceConfig {
  id: string;
  providerName: string;
  serviceName: string;
  category: 'llm' | 'research' | 'image' | 'video' | 'database' | 'sandbox' | 'other';
  billingTier: 'free';
  freeTierStatus:
    | 'Verified Free'
    | 'Built-in Free'
    | 'Paid Only (Blocked)'
    | 'Unverified'
    | 'Disabled';
  apiStatus:
    | 'Connected'
    | 'Setup Required'
    | 'Not Configured'
    | 'Rate Limited'
    | 'Quota Exhausted'
    | 'Error';
  enabled: boolean;
  editable: boolean;
  modelId?: string;
  endpointNote?: string;
  quotaNote: string;
  remainingQuotaVerified: boolean;
  dailyLimit: number;
  rateLimitPerMinute: number;
  rateLimitStatus: 'Healthy' | 'Approaching Limit' | 'Rate Limited' | 'Quota Exhausted' | 'Blocked';
  usedToday: number;
  lastTestedAt?: string;
  lastTestMessage?: string;
}

export interface CostProtectionSummary {
  aiUsageMode: AIUsageMode;
  dailyRequestsUsed: number;
  dailyRequestLimit: number;
  dailyPercentUsed: number;
  approachingLimit: boolean;
  quotaExhausted: boolean;
  blockedPaidModelsCount: number;
  warnings: string[];
}

export type ActivityCategory = 'chat' | 'coding' | 'research' | 'image' | 'video' | 'agent' | 'quotex';

export interface ActivityRecord {
  id: string;
  userId: string;
  userName: string;
  category: ActivityCategory;
  title: string;
  status: 'Completed' | 'In Progress' | 'Awaiting Approval' | 'Failed';
  targetId?: string;
  createdAt: string;
  updatedAt: string;
  isDemo?: boolean;
}

export interface DailyUsagePoint {
  day: string;
  date: string;
  tokens: number;
  requests: number;
  cost: number;
}

export interface DashboardOverviewData {
  aiUsageMode: AIUsageMode;
  costProtection: CostProtectionSummary;
  freeServices: FreeServiceConfig[];
  provider: ProviderHealth;
  recentActivity: ActivityRecord[];
  showingDemoActivity: boolean;
  usage: {
    hasData: boolean;
    totalRequests: number;
    totalTokens: number;
    remainingTokens: number;
    tokenLimit: number;
    percentUsed: number;
    totalImages: number;
    totalVideos: number;
    estimatedCostUsd: number;
    usdBudget: number;
    remainingUsdBudget: number;
    dailySeries: DailyUsagePoint[];
  };
  counts: {
    conversations: number;
    projects: number;
    reports: number;
    images: number;
    videos: number;
    teamMembers: number;
  };
}

export interface ChatAttachment {
  name: string;
  mimeType: string;
  data: string;
  isText: boolean;
  size: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  model?: string;
  createdAt: string;
  attachments?: Array<{ name: string; mimeType: string; size: number }>;
  tokensUsed?: number;
}

export interface Conversation {
  id: string;
  userId: string;
  title: string;
  model: string;
  messages: ChatMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface ProjectFile {
  path: string;
  language: string;
  content: string;
  updatedAt: string;
}

export interface CodingProject {
  id: string;
  userId: string;
  name: string;
  description: string;
  framework: string;
  files: ProjectFile[];
  createdAt: string;
  updatedAt: string;
}

export interface ResearchSource {
  title: string;
  url: string;
  domain: string;
}

export interface ResearchReport {
  id: string;
  userId: string;
  topic: string;
  depth: 'quick' | 'standard' | 'deep';
  model: string;
  summary: string;
  keyFindings: string[];
  fullReportMarkdown: string;
  sources: ResearchSource[];
  createdAt: string;
}

export interface GeneratedImageItem {
  id: string;
  userId: string;
  prompt: string;
  stylePrompt?: string;
  aspectRatio: string;
  model: string;
  mimeType: string;
  dataUrl: string;
  isEdit: boolean;
  createdAt: string;
}

export interface GeneratedVideoItem {
  id: string;
  userId: string;
  prompt: string;
  aspectRatio: '16:9' | '9:16';
  duration: string;
  resolution: string;
  model: string;
  mimeType: string;
  dataUrl: string;
  createdAt: string;
}

export interface AgentPlanStep {
  id: string;
  title: string;
  tool: string;
  status: 'pending' | 'running' | 'completed' | 'awaiting_approval' | 'rejected' | 'failed';
  requiresApproval: boolean;
  detail?: string;
  outputSummary?: string;
}

export interface AgentTaskRun {
  id: string;
  userId: string;
  prompt: string;
  category: ActivityCategory;
  model: string;
  status: 'planning' | 'running' | 'awaiting_approval' | 'completed' | 'failed';
  plan: AgentPlanStep[];
  pendingApproval?: {
    stepId: string;
    actionTitle: string;
    consequence: string;
    payload: Record<string, unknown>;
  };
  finalResult?: string;
  artifacts?: {
    conversationId?: string;
    projectId?: string;
    reportId?: string;
    imageId?: string;
  };
  createdAt: string;
  updatedAt: string;
}

export interface UsageRecord {
  id: string;
  userId: string;
  userName: string;
  category: ActivityCategory;
  model: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  imagesGenerated: number;
  videosGenerated: number;
  estimatedCostUsd: number;
  latencyMs: number;
  createdAt: string;
}

export interface TeamInvite {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  code: string;
  createdBy: string;
  createdAt: string;
  expiresAt: string;
  usedAt?: string;
}

export interface AuditLogEntry {
  id: string;
  actorId: string;
  actorName: string;
  actorRole: UserRole;
  action: string;
  target: string;
  outcome: 'success' | 'denied' | 'error';
  createdAt: string;
}

export interface ErrorLogEntry {
  id: string;
  endpoint: string;
  model?: string;
  userId?: string;
  message: string;
  statusCode: number;
  createdAt: string;
}

export interface AdminOverviewData {
  aiUsageMode: AIUsageMode;
  costProtection: CostProtectionSummary;
  users: SafeUser[];
  invites: TeamInvite[];
  providers: ProviderConfig[];
  providerHealth: ProviderHealth[];
  freeServices: FreeServiceConfig[];
  models: AIModelConfig[];
  auditLogs: AuditLogEntry[];
  errorLogs: ErrorLogEntry[];
  usageRecords: UsageRecord[];
  agentRunsCount: number;
}
