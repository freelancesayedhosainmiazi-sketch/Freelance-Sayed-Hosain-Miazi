export type HistoryModule =
  | 'ai_chat'
  | 'agent_mode'
  | 'coding_studio'
  | 'image_studio'
  | 'video_studio'
  | 'quotex_lab';

export type HistoryConversationStatus =
  | 'active'
  | 'streaming'
  | 'interrupted'
  | 'completed'
  | 'failed'
  | 'pending_approval'
  | 'paused'
  | 'cancelled';

export type HistoryMessageRole = 'user' | 'assistant' | 'system' | 'tool';

export type HistoryMessageType =
  | 'text'
  | 'code'
  | 'plan'
  | 'result'
  | 'image_analysis'
  | 'image_gen'
  | 'video_gen'
  | 'research'
  | 'error';

export type HistoryMessageStatus =
  | 'completed'
  | 'streaming'
  | 'interrupted'
  | 'failed'
  | 'pending_approval';

export interface HistoryConversationRecord {
  id: string;
  userId: string;
  userName?: string;
  title: string;
  module: HistoryModule;
  createdAt: string;
  updatedAt: string;
  lastMessageAt: string;
  isPinned: boolean;
  isArchived: boolean;
  status: HistoryConversationStatus;
  projectId: string | null;
  projectName: string | null;
  model: string | null;
  titleEdited: boolean;
  metadata: Record<string, unknown>;
  messageCount?: number;
  lastMessagePreview?: string;
}

export interface HistoryMessageRecord {
  id: string;
  conversationId: string;
  role: HistoryMessageRole;
  content: string;
  messageType: HistoryMessageType;
  createdAt: string;
  model: string | null;
  metadata: Record<string, unknown>;
  status: HistoryMessageStatus;
  seq: number;
  attachments?: HistoryAttachmentRecord[];
}

export interface HistoryAttachmentRecord {
  id: string;
  conversationId: string;
  messageId: string | null;
  fileName: string;
  fileType: string;
  storageReference: string;
  sizeBytes: number;
  createdAt: string;
  available?: boolean;
}

export interface HistoryTaskReferenceRecord {
  id: string;
  conversationId: string;
  taskId: string;
  module: HistoryModule;
  projectId: string | null;
  createdAt: string;
}

export interface HistoryListResponse {
  conversations: HistoryConversationRecord[];
  total: number;
  nextCursor: number | null;
  hasMore: boolean;
  countsByModule: Record<string, number>;
}

export interface HistoryLinkedTaskDetail {
  task: {
    id: string;
    projectId: string;
    title: string;
    prompt: string;
    status: string;
    executionMode: string;
    assignedAgentId: string;
    progressPct: number;
    errorMessage: string | null;
    resultMarkdown: string | null;
    plan: {
      goalSummary?: string;
      steps?: Array<{
        key: string;
        title: string;
        description: string;
        agentId: string;
        toolName: string;
      }>;
    } | null;
    finalArtifacts: Array<{
      type: string;
      title: string;
      refId?: string;
      path?: string;
      url?: string;
    }>;
    startedAt: string | null;
    completedAt: string | null;
    createdAt: string;
    updatedAt: string;
  };
  steps: Array<{
    id: string;
    stepOrder: number;
    title: string;
    description: string;
    assignedAgentId: string;
    toolName: string;
    status: string;
    errorMessage: string | null;
    startedAt: string | null;
    completedAt: string | null;
  }>;
  toolExecutions: Array<{
    id: string;
    toolId: string;
    agentId: string;
    status: string;
    durationMs: number;
    errorMessage: string | null;
    createdAt: string;
  }>;
}

export interface HistoryConversationDetailResponse {
  conversation: HistoryConversationRecord;
  messages: HistoryMessageRecord[];
  totalMessages: number;
  hasMoreMessages: boolean;
  oldestLoadedSeq: number | null;
  attachments: HistoryAttachmentRecord[];
  taskReferences: HistoryTaskReferenceRecord[];
  linkedTasks: HistoryLinkedTaskDetail[];
  projectAvailable: boolean;
}
