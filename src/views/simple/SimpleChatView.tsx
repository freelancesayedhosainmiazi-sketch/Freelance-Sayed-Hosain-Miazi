import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  ChevronRight,
  Download,
  FileText,
  Loader2,
  Paperclip,
  Plus,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import { apiRequest, downloadAuthorizedFile } from '../../lib/api';
import type {
  AgentProfile,
  AgentTaskRecord,
  ApprovalRequestRecord,
  ExecutionMode,
  KnowledgeDocument,
  TaskStepRecord,
} from '../../lib/agentTypes';
import type { HistoryMessageRecord } from '../../lib/historyTypes';
import { MarkdownRenderer } from '../../components/MarkdownRenderer';

interface SimpleChatViewProps {
  projectId: string;
  agents: AgentProfile[];
  approvals: ApprovalRequestRecord[];
  defaultExecutionMode: ExecutionMode;
  initialHistoryConversationId?: string | null;
  restoredMessages?: HistoryMessageRecord[];
  restoredTaskId?: string | null;
  projectUnavailableNotice?: string | null;
  onStartNewSession?: () => void;
  onRefreshWorkspace: (targetProjectId?: string) => Promise<void>;
  onOpenTaskInTasks: (taskId: string) => void;
  onOpenFiles: () => void;
}

const MODE_LABELS: Array<{ value: ExecutionMode; label: string }> = [
  { value: 'SUPERVISED_AGENT', label: 'Auto (Supervised)' },
  { value: 'ASSISTANT', label: 'Plan & Confirm' },
  { value: 'AUTONOMOUS', label: 'Autonomous' },
];

export const SimpleChatView: React.FC<SimpleChatViewProps> = ({
  projectId,
  agents,
  approvals,
  defaultExecutionMode,
  initialHistoryConversationId,
  restoredMessages,
  restoredTaskId,
  projectUnavailableNotice,
  onStartNewSession,
  onRefreshWorkspace,
  onOpenTaskInTasks,
  onOpenFiles,
}) => {
  const [prompt, setPrompt] = useState('');
  const [executionMode, setExecutionMode] = useState<ExecutionMode>(defaultExecutionMode);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [failedPrompt, setFailedPrompt] = useState<string | null>(null);

  useEffect(() => {
    setExecutionMode(defaultExecutionMode);
  }, [defaultExecutionMode]);

  // Attached file indicator
  const [attachedFiles, setAttachedFiles] = useState<string[]>([]);
  const [uploadingFile, setUploadingFile] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // History conversation thread & currently displayed task status/result
  const [historyConversationId, setHistoryConversationId] = useState<string | null>(
    initialHistoryConversationId || null
  );
  const [sessionMessages, setSessionMessages] = useState<HistoryMessageRecord[]>(
    restoredMessages || []
  );
  const [activeTaskId, setActiveTaskId] = useState<string | null>(restoredTaskId || null);
  const [activeTask, setActiveTask] = useState<AgentTaskRecord | null>(null);
  const [activeSteps, setActiveSteps] = useState<TaskStepRecord[]>([]);
  const [projectFiles, setProjectFiles] = useState<KnowledgeDocument[]>([]);
  const [decidingApproval, setDecidingApproval] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);

  useEffect(() => {
    setHistoryConversationId(initialHistoryConversationId || null);
    setSessionMessages(restoredMessages || []);
    setActiveTaskId(restoredTaskId || null);
    if (!restoredTaskId) {
      setActiveTask(null);
      setActiveSteps([]);
    }
  }, [initialHistoryConversationId, restoredMessages, restoredTaskId]);

  const loadTaskDetail = async (taskId: string) => {
    try {
      const [detailRes, filesRes] = await Promise.all([
        apiRequest<{ task: AgentTaskRecord; steps: TaskStepRecord[] }>(
          `/api/agents/tasks/${taskId}`
        ),
        apiRequest<{ documents: KnowledgeDocument[] }>(`/api/agents/files?projectId=${projectId}`),
      ]);
      setActiveTask(detailRes.task);
      setActiveSteps(detailRes.steps);
      setProjectFiles(filesRes.documents);
    } catch {
      // handled gracefully
    }
  };

  useEffect(() => {
    if (activeTaskId) {
      void loadTaskDetail(activeTaskId);
    }
  }, [activeTaskId, projectId]);

  useEffect(() => {
    if (!activeTask) return;
    if (!['Running', 'Planning', 'Queued'].includes(activeTask.status)) return;
    const timer = window.setInterval(() => {
      void loadTaskDetail(activeTask.id);
      void onRefreshWorkspace(projectId);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [activeTask?.id, activeTask?.status, projectId]);

  const handleAttachFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingFile(true);
    setErrorMsg(null);
    try {
      const isText =
        file.type.startsWith('text/') ||
        /\.(txt|md|csv|json|ts|tsx|js|html|css|log|yaml|yml)$/i.test(file.name);
      const content = isText
        ? await file.text()
        : await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => {
              const str = String(reader.result || '');
              resolve(str.includes(',') ? str.split(',')[1] : str);
            };
            reader.onerror = () => reject(new Error('Failed to read file.'));
            reader.readAsDataURL(file);
          });

      await apiRequest('/api/agents/files/upload', {
        method: 'POST',
        body: {
          projectId,
          filename: file.name,
          mimeType: file.type || 'text/plain',
          content,
          isBase64: !isText,
        },
      });
      setAttachedFiles((prev) => (prev.includes(file.name) ? prev : [...prev, file.name]));
      await onRefreshWorkspace(projectId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'File upload failed.');
    } finally {
      setUploadingFile(false);
      e.target.value = '';
    }
  };

  const handleExecute = async (e?: React.FormEvent, retryText?: string) => {
    e?.preventDefault();
    const trimmed = (retryText ?? prompt).trim();
    if (!trimmed || submitting) return;

    setSubmitting(true);
    setErrorMsg(null);
    setFailedPrompt(null);
    setExportNote(null);

    const fileSuffix =
      attachedFiles.length > 0 ? `\n\n[Attached project files: ${attachedFiles.join(', ')}]` : '';
    const fullPrompt = retryText ? trimmed : `${trimmed}${fileSuffix}`;

    try {
      const res = await apiRequest<{
        sessionId: string;
        historyConversationId?: string;
        task: AgentTaskRecord | null;
        steps?: TaskStepRecord[];
      }>('/api/agents/command', {
        method: 'POST',
        body: {
          projectId,
          prompt: fullPrompt,
          executionMode,
          preferredAgentId: 'agent-master',
          autoExecute: true,
          historyConversationId: historyConversationId || undefined,
        },
      });

      if (res.historyConversationId) {
        setHistoryConversationId(res.historyConversationId);
      }
      const nowIso = new Date().toISOString();
      setSessionMessages((prev) => [
        ...prev,
        {
          id: `local-u-${Date.now()}`,
          conversationId: res.historyConversationId || historyConversationId || 'pending',
          role: 'user',
          content: fullPrompt,
          messageType: 'text',
          createdAt: nowIso,
          model: executionMode,
          metadata: {},
          status: 'completed',
          seq: prev.length + 1,
        },
      ]);

      setPrompt('');
      setAttachedFiles([]);
      if (res.task) {
        setActiveTaskId(res.task.id);
        setActiveTask(res.task);
        setActiveSteps(res.steps || []);
      }
      await onRefreshWorkspace(projectId);
      window.dispatchEvent(new CustomEvent('osbd-history-updated'));
      if (res.task) {
        await loadTaskDetail(res.task.id);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Execution failed.');
      setFailedPrompt(fullPrompt);
    } finally {
      setSubmitting(false);
    }
  };

  const handleApprovalDecision = async (
    approvalId: string,
    decision: 'approved' | 'rejected'
  ) => {
    setDecidingApproval(true);
    setErrorMsg(null);
    try {
      const res = await apiRequest<{ task: AgentTaskRecord | null }>(
        `/api/agents/approvals/${approvalId}/decide`,
        {
          method: 'POST',
          body: { decision },
        }
      );
      await onRefreshWorkspace(projectId);
      if (res.task) {
        setActiveTask(res.task);
        await loadTaskDetail(res.task.id);
      } else if (activeTaskId) {
        await loadTaskDetail(activeTaskId);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to submit approval decision.');
    } finally {
      setDecidingApproval(false);
    }
  };

  const handleExportTaskResult = async (format: 'md' | 'pdf') => {
    if (!activeTask?.resultMarkdown) return;
    setExportNote(null);
    try {
      const res = await apiRequest<{ document: KnowledgeDocument }>('/api/agents/files/export', {
        method: 'POST',
        body: {
          projectId,
          filename:
            activeTask.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32) || 'result',
          format,
          content: activeTask.resultMarkdown,
        },
      });
      setExportNote(`Saved "${res.document.filename}" to Files`);
      await loadTaskDetail(activeTask.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Export failed.');
    }
  };

  const handleDownloadDocument = async (doc: KnowledgeDocument) => {
    try {
      await downloadAuthorizedFile(
        `/api/agents/files/${doc.id}/download?projectId=${projectId}`,
        doc.filename
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to download file.');
    }
  };

  const currentStep =
    activeSteps.find((s) => s.status === 'Running' || s.status === 'Pending Approval') ||
    activeSteps.find((s) => s.status !== 'Completed') ||
    activeSteps[activeSteps.length - 1];

  const workingAgentId =
    currentStep?.assignedAgentId || activeTask?.assignedAgentId || 'agent-master';
  const workingAgentName =
    agents.find((a) => a.id === workingAgentId)?.name || 'Master Agent';

  const pendingApproval = activeTask
    ? approvals.find((a) => a.status === 'pending' && a.taskId === activeTask.id)
    : undefined;

  const generatedDocs = activeTask
    ? projectFiles.filter((doc) => {
        const artifactMatch = activeTask.finalArtifacts?.some(
          (art) => art.refId === doc.id || art.title === doc.filename
        );
        const recentMatch =
          activeTask.startedAt &&
          new Date(doc.createdAt).getTime() >= new Date(activeTask.startedAt).getTime() - 5000;
        return artifactMatch || recentMatch;
      })
    : [];

  const statusDot = (status: AgentTaskRecord['status']) => {
    switch (status) {
      case 'Completed':
        return 'bg-emerald-400';
      case 'Failed':
        return 'bg-rose-400';
      case 'Pending Approval':
      case 'Waiting for Input':
      case 'Paused':
        return 'bg-amber-400';
      case 'Cancelled':
        return 'bg-slate-500';
      default:
        return 'bg-emerald-400 animate-pulse';
    }
  };

  return (
    <div className="max-w-3xl mx-auto w-full min-h-[calc(100dvh-100px)] lg:h-[calc(100dvh-120px)] flex flex-col justify-between px-2 sm:px-4">
      {/* Upper Scrollable Workspace Area */}
      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col pt-2 pb-4 space-y-4">
        {projectUnavailableNotice && (
          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 flex items-center gap-2 shrink-0">
            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>{projectUnavailableNotice}</span>
          </div>
        )}

        {/* Centered Empty Greeting above the bottom composer */}
        {!activeTask && !submitting && sessionMessages.length === 0 && (
          <div className="flex-1 flex flex-col items-center justify-center text-center py-8 px-2 space-y-2">
            <h2 className="font-display text-2xl sm:text-3xl font-semibold text-white tracking-tight">
              What would you like your AI team to do?
            </h2>
            <p className="text-xs sm:text-sm text-slate-400 max-w-md">
              Give instructions below — OSBD agents will plan, run tools, and deliver results.
            </p>
          </div>
        )}

        {sessionMessages.length > 0 && (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-[11px] text-slate-400 px-1">
              <span>Agent Session Transcript ({sessionMessages.length} messages)</span>
              <button
                type="button"
                onClick={() => {
                  setHistoryConversationId(null);
                  setSessionMessages([]);
                  setActiveTaskId(null);
                  setActiveTask(null);
                  setActiveSteps([]);
                  onStartNewSession?.();
                }}
                className="inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-300"
              >
                <Plus className="w-3 h-3" />
                <span>New Session</span>
              </button>
            </div>
            {sessionMessages.map((msg) => {
              // Avoid rendering the very last assistant result duplicate if activeTask is already displaying it
              if (
                activeTask &&
                msg.role === 'assistant' &&
                msg.metadata?.taskId === activeTask.id &&
                activeTask.resultMarkdown
              ) {
                return null;
              }
              return (
                <div
                  key={msg.id}
                  className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={
                      msg.role === 'user'
                        ? 'max-w-[85%] rounded-2xl rounded-tr-sm px-4 py-2.5 bg-emerald-600/20 border border-emerald-500/35 text-xs sm:text-sm text-white whitespace-pre-wrap'
                        : 'w-full rounded-2xl bg-[#0D1528] border border-slate-800 px-4 py-3 text-xs sm:text-sm text-slate-200'
                    }
                  >
                    {msg.role === 'user' ? (
                      msg.content
                    ) : (
                      <MarkdownRenderer content={msg.content} />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {errorMsg && (
          <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <span>{errorMsg}</span>
            <div className="flex items-center gap-2">
              {failedPrompt && (
                <button
                  type="button"
                  onClick={() => void handleExecute(undefined, failedPrompt)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-semibold"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Retry</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setFailedPrompt(null);
                }}
                className="text-rose-300 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Execution Progress, Agent Activity & Final Result */}
        {(submitting || activeTask) && (
          <section className="rounded-2xl bg-[#0D1528] border border-slate-800 p-4 sm:p-5 space-y-4">
            {submitting && !activeTask ? (
              <div className="flex items-center gap-3 text-sm text-slate-200">
                <Loader2 className="w-4 h-4 animate-spin text-emerald-400 shrink-0" />
                <div>
                  <div className="font-medium">Planning and coordinating agents…</div>
                  <div className="text-xs text-slate-400">Active agent: Master Agent</div>
                </div>
              </div>
            ) : activeTask ? (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-xs text-slate-400">
                      <span className={`w-2 h-2 rounded-full shrink-0 ${statusDot(activeTask.status)}`} />
                      <span className="font-medium text-slate-200">{activeTask.status}</span>
                      <span>·</span>
                      <span className="inline-flex items-center gap-1 text-emerald-300">
                        <Bot className="w-3.5 h-3.5" />
                        {workingAgentName}
                      </span>
                      <span className="font-mono tabular-nums text-slate-500">
                        ({activeTask.progressPct}%)
                      </span>
                    </div>
                    <h3 className="font-display text-sm sm:text-base font-semibold text-white break-words">
                      {activeTask.title}
                    </h3>
                    {currentStep && activeTask.status !== 'Completed' && (
                      <p className="text-xs text-slate-400">Currently: {currentStep.title}</p>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => onOpenTaskInTasks(activeTask.id)}
                    className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-emerald-300 shrink-0"
                  >
                    <span>Inspect in Tasks</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Clean Green Progress Bar */}
                <div className="w-full h-1.5 rounded-full bg-slate-900 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-emerald-500 to-teal-400 transition-all duration-300"
                    style={{ width: `${activeTask.progressPct}%` }}
                  />
                </div>

                {/* Approval Prompt (shown only when required) */}
                {(activeTask.status === 'Pending Approval' || pendingApproval) && (
                  <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-3">
                    <div className="flex items-start gap-2.5">
                      <ShieldAlert className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <div className="text-xs font-semibold text-amber-200">
                          Approval Required: {pendingApproval?.actionTitle || 'Sensitive Action'}
                        </div>
                        <p className="text-xs text-amber-100/80">
                          {pendingApproval?.expectedImpact ||
                            'Confirm before the agent proceeds with this step.'}
                        </p>
                      </div>
                    </div>
                    {pendingApproval && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={decidingApproval}
                          onClick={() => void handleApprovalDecision(pendingApproval.id, 'approved')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Approve & Continue</span>
                        </button>
                        <button
                          type="button"
                          disabled={decidingApproval}
                          onClick={() => void handleApprovalDecision(pendingApproval.id, 'rejected')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/30 text-xs font-medium text-rose-200 disabled:opacity-50"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Reject</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {activeTask.errorMessage && (
                  <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200">
                    {activeTask.errorMessage}
                  </div>
                )}

                {activeTask.resultMarkdown && (
                  <div className="pt-3 border-t border-slate-800/80 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-emerald-400">Result</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleExportTaskResult('md')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 hover:border-emerald-500/40 text-[11px] text-slate-300 hover:text-white"
                        >
                          <Download className="w-3 h-3" />
                          <span>Save .MD</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleExportTaskResult('pdf')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 hover:border-emerald-500/40 text-[11px] text-slate-300 hover:text-white"
                        >
                          <Download className="w-3 h-3" />
                          <span>Save .PDF</span>
                        </button>
                      </div>
                    </div>
                    {exportNote && <div className="text-[11px] text-emerald-300">{exportNote}</div>}
                    <div className="text-sm text-slate-100 leading-relaxed pr-1">
                      <MarkdownRenderer content={activeTask.resultMarkdown} />
                    </div>
                  </div>
                )}

                {generatedDocs.length > 0 && (
                  <div className="pt-3 border-t border-slate-800/80 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-300">Generated Files</span>
                      <button
                        type="button"
                        onClick={onOpenFiles}
                        className="text-[11px] text-emerald-400 hover:text-emerald-300"
                      >
                        Open Files →
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {generatedDocs.map((doc) => (
                        <button
                          key={doc.id}
                          type="button"
                          onClick={() => void handleDownloadDocument(doc)}
                          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 hover:border-emerald-500/40 text-xs text-slate-200"
                        >
                          <FileText className="w-3.5 h-3.5 text-emerald-400" />
                          <span className="truncate max-w-[180px]">{doc.filename}</span>
                          <Download className="w-3 h-3 text-slate-400" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : null}
          </section>
        )}
      </div>

      {/* Pinned Premium Bottom Command Box */}
      <div className="sticky bottom-2 lg:static shrink-0 pt-2 pb-1 z-20">
        <form
          onSubmit={handleExecute}
          className="rounded-2xl bg-[#0D1528]/95 backdrop-blur-xl border border-emerald-500/30 focus-within:border-emerald-400/80 shadow-[0_-10px_40px_rgba(0,0,0,0.55),0_0_28px_rgba(16,185,129,0.1)] transition-all p-3.5 sm:p-4 space-y-2.5"
        >
          <textarea
            rows={2}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleExecute();
              }
            }}
            placeholder="Give instructions to OSBD AI Agent..."
            className="w-full resize-none bg-transparent text-sm sm:text-[15px] text-white placeholder:text-slate-500 focus:outline-none leading-relaxed"
          />

          {attachedFiles.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {attachedFiles.map((fname) => (
                <span
                  key={fname}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700/80 text-[11px] text-slate-200"
                >
                  <FileText className="w-3 h-3 text-emerald-400" />
                  <span className="truncate max-w-[180px]">{fname}</span>
                  <button
                    type="button"
                    onClick={() => setAttachedFiles((prev) => prev.filter((f) => f !== fname))}
                    className="text-slate-400 hover:text-white"
                    aria-label={`Remove ${fname}`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                onChange={handleAttachFile}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploadingFile}
                className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-slate-800 text-xs text-slate-300 hover:text-white transition-colors"
              >
                {uploadingFile ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                ) : (
                  <Paperclip className="w-3.5 h-3.5 text-slate-400" />
                )}
                <span>{uploadingFile ? 'Uploading…' : 'Attach File'}</span>
              </button>

              <select
                value={executionMode}
                onChange={(e) => setExecutionMode(e.target.value as ExecutionMode)}
                aria-label="Agent mode"
                className="min-h-[38px] bg-slate-900/90 hover:bg-slate-800 border border-slate-800 rounded-xl px-3 text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
              >
                {MODE_LABELS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="submit"
              disabled={submitting || !prompt.trim()}
              className="inline-flex items-center gap-2 px-5 min-h-[40px] rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-500 hover:to-emerald-400 text-xs sm:text-sm font-semibold text-white disabled:opacity-45 transition-all shadow-md shadow-emerald-950/60"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Executing…</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>Execute</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
