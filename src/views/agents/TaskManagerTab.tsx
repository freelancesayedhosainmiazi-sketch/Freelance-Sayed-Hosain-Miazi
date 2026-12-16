import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  GitBranch,
  Pause,
  Play,
  RotateCcw,
  Search,
  ShieldAlert,
  Square,
  Wrench,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import type {
  AgentCommunicationRecord,
  AgentDelegationRecord,
  AgentProfile,
  AgentTaskPlan,
  AgentTaskRecord,
  AgentTaskStatus,
  TaskCheckpointRecord,
  TaskDependencyRecord,
  TaskStepRecord,
  ToolExecutionRecord,
} from '../../lib/agentTypes';
import { MarkdownRenderer } from '../../components/MarkdownRenderer';

interface TaskManagerTabProps {
  projectId: string;
  tasks: AgentTaskRecord[];
  agents: AgentProfile[];
  selectedTaskId: string | null;
  onSelectTask: (taskId: string | null) => void;
  onTasksChanged: () => void;
}

interface TaskDetailPayload {
  task: AgentTaskRecord;
  steps: TaskStepRecord[];
  dependencies: TaskDependencyRecord[];
  checkpoints: TaskCheckpointRecord[];
  delegations: AgentDelegationRecord[];
  communications: AgentCommunicationRecord[];
  toolExecutions: ToolExecutionRecord[];
}

export const TaskManagerTab: React.FC<TaskManagerTabProps> = ({
  projectId,
  tasks,
  agents,
  selectedTaskId,
  onSelectTask,
  onTasksChanged,
}) => {
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [detail, setDetail] = useState<TaskDetailPayload | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [editingPlan, setEditingPlan] = useState<AgentTaskPlan | null>(null);
  const [exportMessage, setExportMessage] = useState<string | null>(null);

  const loadDetail = async (id: string) => {
    setLoadingDetail(true);
    setActionError(null);
    try {
      const res = await apiRequest<TaskDetailPayload>(`/api/agents/tasks/${id}`);
      setDetail(res);
      setEditingPlan(res.task.plan);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to load task details.');
    } finally {
      setLoadingDetail(false);
    }
  };

  useEffect(() => {
    if (selectedTaskId) {
      void loadDetail(selectedTaskId);
    } else if (tasks[0]) {
      onSelectTask(tasks[0].id);
    } else {
      setDetail(null);
    }
  }, [selectedTaskId, tasks.length]);

  const filteredTasks = tasks.filter((t) => {
    if (statusFilter !== 'all' && t.status !== statusFilter) return false;
    if (searchTerm.trim()) {
      const q = searchTerm.toLowerCase();
      return t.title.toLowerCase().includes(q) || t.prompt.toLowerCase().includes(q);
    }
    return true;
  });

  const runControl = async (action: 'pause' | 'cancel' | 'resume' | 'duplicate') => {
    if (!detail) return;
    setBusyAction(true);
    setActionError(null);
    try {
      const res = await apiRequest<{ task: AgentTaskRecord }>(`/api/agents/tasks/${detail.task.id}/${action}`, {
        method: 'POST',
      });
      onTasksChanged();
      if (action === 'duplicate') {
        onSelectTask(res.task.id);
      } else {
        await loadDetail(detail.task.id);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : `Failed to ${action} task.`);
    } finally {
      setBusyAction(false);
    }
  };

  const handleSaveAndRunPlan = async () => {
    if (!detail || !editingPlan) return;
    setBusyAction(true);
    setActionError(null);
    try {
      await apiRequest(`/api/agents/tasks/${detail.task.id}/plan`, {
        method: 'PUT',
        body: { plan: editingPlan, runNow: true },
      });
      onTasksChanged();
      await loadDetail(detail.task.id);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to execute updated plan.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleExportDeliverable = async (format: 'md' | 'pdf') => {
    if (!detail?.task.resultMarkdown) return;
    setBusyAction(true);
    setExportMessage(null);
    try {
      const res = await apiRequest<{ document: { id: string; filename: string } }>('/api/agents/files/export', {
        method: 'POST',
        body: {
          projectId,
          filename: `task-${detail.task.id}`,
          format,
          content: detail.task.resultMarkdown,
        },
      });
      setExportMessage(`Saved "${res.document.filename}" to Project Files.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setBusyAction(false);
    }
  };

  const statusColor = (status: AgentTaskStatus) => {
    switch (status) {
      case 'Completed':
        return 'text-emerald-400';
      case 'Failed':
        return 'text-rose-400';
      case 'Pending Approval':
      case 'Waiting for Input':
      case 'Paused':
        return 'text-amber-300';
      case 'Cancelled':
        return 'text-slate-500';
      default:
        return 'text-blue-400';
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Left 4 Cols: Task Queue & Filter List */}
      <div className="lg:col-span-4 rounded-xl bg-[#0D1528] border border-slate-800/80 p-4 flex flex-col gap-3 max-h-[760px]">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-white">Task Queue ({filteredTasks.length})</h3>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter tasks by status"
            className="bg-slate-900 border border-slate-700/80 rounded-lg px-2 py-1 text-xs text-slate-200"
          >
            <option value="all">All Statuses</option>
            <option value="Running">Running</option>
            <option value="Pending Approval">Pending Approval</option>
            <option value="Waiting for Input">Waiting for Input</option>
            <option value="Paused">Paused</option>
            <option value="Completed">Completed</option>
            <option value="Failed">Failed</option>
            <option value="Cancelled">Cancelled</option>
          </select>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Filter tasks..."
            className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
          />
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-800/70">
          {filteredTasks.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">No matching tasks found.</div>
          ) : (
            filteredTasks.map((t) => {
              const active = detail?.task.id === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onSelectTask(t.id)}
                  className={`w-full text-left py-3 px-2.5 rounded-lg transition-colors ${
                    active ? 'bg-blue-600/15' : 'hover:bg-slate-900/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white truncate">{t.title}</span>
                    <span className={`text-[11px] font-mono shrink-0 ${statusColor(t.status)}`}>
                      {t.status}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400 font-mono tabular-nums">
                    <span>{t.executionMode}</span>
                    <span>{t.progressPct}%</span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right 8 Cols: Task Inspector, Plan Editor, Collaboration & Output */}
      <div className="lg:col-span-8 space-y-4">
        {loadingDetail && (
          <div className="p-6 rounded-xl bg-[#0D1528] border border-slate-800/80 text-xs text-slate-400">
            Loading task execution details…
          </div>
        )}

        {actionError && (
          <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200">
            {actionError}
          </div>
        )}

        {exportMessage && (
          <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-200">
            {exportMessage}
          </div>
        )}

        {!detail && !loadingDetail ? (
          <div className="p-10 rounded-xl bg-[#0D1528] border border-slate-800/80 text-center text-xs text-slate-400">
            Select a task from the queue or submit a new command above.
          </div>
        ) : detail ? (
          <>
            {/* Header & Task Controls */}
            <div className="p-4 rounded-xl bg-[#0D1528] border border-slate-800/80 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-[11.5px] font-mono text-slate-400">
                    <span>{detail.task.id}</span>
                    <span>·</span>
                    <span className={statusColor(detail.task.status)}>{detail.task.status}</span>
                    <span>·</span>
                    <span>{detail.task.executionMode}</span>
                    <span>·</span>
                    <span className="tabular-nums">{detail.task.progressPct}%</span>
                  </div>
                  <h3 className="text-base font-display font-bold text-white mt-1 break-words">
                    {detail.task.title}
                  </h3>
                  <p className="text-xs text-slate-300 mt-1 break-words">{detail.task.prompt}</p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {(detail.task.status === 'Running' || detail.task.status === 'Queued') && (
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => runControl('pause')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 disabled:opacity-50"
                    >
                      <Pause className="w-3.5 h-3.5" />
                      <span>Pause</span>
                    </button>
                  )}
                  {(detail.task.status === 'Paused' ||
                    detail.task.status === 'Waiting for Input' ||
                    detail.task.status === 'Failed') && (
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => runControl('resume')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white disabled:opacity-50"
                    >
                      {detail.task.status === 'Failed' ? (
                        <RotateCcw className="w-3.5 h-3.5" />
                      ) : (
                        <Play className="w-3.5 h-3.5" />
                      )}
                      <span>{detail.task.status === 'Failed' ? 'Retry Task' : 'Resume / Run'}</span>
                    </button>
                  )}
                  {detail.task.status !== 'Completed' && detail.task.status !== 'Cancelled' && (
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => runControl('cancel')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-xs text-rose-200 disabled:opacity-50"
                    >
                      <Square className="w-3.5 h-3.5" />
                      <span>Cancel</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => runControl('duplicate')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 hover:border-slate-600 text-xs text-slate-200 disabled:opacity-50"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Duplicate</span>
                  </button>
                </div>
              </div>

              {detail.task.errorMessage && (
                <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200">
                  Error: {detail.task.errorMessage}
                </div>
              )}

              {/* Progress Bar */}
              <div className="w-full h-1.5 rounded-full bg-slate-900 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-blue-500 to-emerald-400 transition-all duration-300"
                  style={{ width: `${detail.task.progressPct}%` }}
                />
              </div>
            </div>

            {/* Editable Plan (when Waiting for Input or Draft) */}
            {(detail.task.status === 'Waiting for Input' || detail.task.status === 'Paused') &&
              editingPlan && (
                <div className="p-4 rounded-xl bg-[#0D1528] border border-blue-500/30 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-semibold text-white">
                        Interactive Task Plan Editor (Edit Before Execution)
                      </h4>
                      <p className="text-[11px] text-slate-400">
                        Reassign specialized agents or edit instructions before running remaining steps.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={handleSaveAndRunPlan}
                      className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
                    >
                      Save Plan & Execute
                    </button>
                  </div>

                  <div className="space-y-2">
                    {editingPlan.steps.map((s, idx) => (
                      <div
                        key={s.key}
                        className="p-3 rounded-lg bg-slate-900/80 border border-slate-800 grid grid-cols-1 md:grid-cols-12 gap-2 items-center"
                      >
                        <div className="md:col-span-4">
                          <input
                            type="text"
                            value={s.title}
                            onChange={(e) => {
                              const next = [...editingPlan.steps];
                              next[idx] = { ...s, title: e.target.value };
                              setEditingPlan({ ...editingPlan, steps: next });
                            }}
                            className="w-full px-2.5 py-1.5 rounded bg-slate-950 border border-slate-700 text-xs text-white"
                          />
                        </div>
                        <div className="md:col-span-4">
                          <input
                            type="text"
                            value={s.description}
                            onChange={(e) => {
                              const next = [...editingPlan.steps];
                              next[idx] = { ...s, description: e.target.value };
                              setEditingPlan({ ...editingPlan, steps: next });
                            }}
                            className="w-full px-2.5 py-1.5 rounded bg-slate-950 border border-slate-700 text-xs text-slate-200"
                          />
                        </div>
                        <div className="md:col-span-4">
                          <select
                            value={s.agentId}
                            onChange={(e) => {
                              const next = [...editingPlan.steps];
                              next[idx] = { ...s, agentId: e.target.value };
                              setEditingPlan({ ...editingPlan, steps: next });
                            }}
                            className="w-full px-2 py-1.5 rounded bg-slate-950 border border-slate-700 text-xs text-slate-200"
                          >
                            {agents.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

            {/* Execution Steps & Dependencies */}
            <div className="p-4 rounded-xl bg-[#0D1528] border border-slate-800/80 space-y-3">
              <h4 className="text-xs font-semibold text-white">Execution Steps & Dependencies</h4>
              <div className="space-y-2">
                {detail.steps.map((step) => {
                  const agentName =
                    agents.find((a) => a.id === step.assignedAgentId)?.name || step.assignedAgentId;
                  const stepDeps = detail.dependencies.filter((d) => d.stepId === step.id);
                  return (
                    <div
                      key={step.id}
                      className="p-3 rounded-lg bg-slate-900/70 border border-slate-800 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {step.status === 'Completed' ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                          ) : step.status === 'Failed' ? (
                            <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                          ) : step.status === 'Pending Approval' ? (
                            <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
                          ) : (
                            <GitBranch className="w-4 h-4 text-blue-400 shrink-0" />
                          )}
                          <span className="text-xs font-semibold text-white truncate">
                            {step.stepOrder}. {step.title}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-slate-400">
                          {agentName} · {step.toolName} · {step.status}
                        </div>
                      </div>
                      <p className="text-[11.5px] text-slate-400">{step.description}</p>
                      {stepDeps.length > 0 && (
                        <div className="text-[10.5px] font-mono text-slate-500">
                          Depends on: {stepDeps.map((d) => d.dependsOnStepId).join(', ')}
                        </div>
                      )}
                      {step.errorMessage && (
                        <div className="text-[11px] text-rose-300">{step.errorMessage}</div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* QA Verification Report */}
            {detail.task.qaReview && (
              <div className="p-4 rounded-xl bg-[#0D1528] border border-slate-800/80 space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold text-white">QA & Verification Summary</h4>
                  <span
                    className={`text-xs font-mono tabular-nums ${
                      detail.task.qaReview.passed ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  >
                    {detail.task.qaReview.checksPassed}/{detail.task.qaReview.checksRun} checks passed
                  </span>
                </div>
                <p className="text-xs text-slate-300">{detail.task.qaReview.verdictNote}</p>
                {detail.task.qaReview.issues.length > 0 && (
                  <ul className="space-y-1 text-xs text-amber-200 list-disc pl-4">
                    {detail.task.qaReview.issues.map((iss, idx) => (
                      <li key={idx}>
                        [{iss.severity}] {iss.message}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {/* Final Verified Result + Export */}
            {detail.task.resultMarkdown && (
              <div className="p-4 rounded-xl bg-[#0D1528] border border-slate-800/80 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold text-emerald-400">Task Output & Deliverable</h4>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleExportDeliverable('md')}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-[11px] text-slate-200 hover:border-slate-600"
                    >
                      <Download className="w-3 h-3" />
                      <span>Export MD</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportDeliverable('pdf')}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-[11px] text-slate-200 hover:border-slate-600"
                    >
                      <Download className="w-3 h-3" />
                      <span>Export PDF</span>
                    </button>
                  </div>
                </div>
                <div className="text-xs text-slate-100 leading-relaxed max-h-[460px] overflow-y-auto pr-1">
                  <MarkdownRenderer content={detail.task.resultMarkdown} />
                </div>
              </div>
            )}

            {/* Tool Executions, Communications & Checkpoints */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-xl bg-[#0D1528] border border-slate-800/80 space-y-2">
                <div className="flex items-center gap-2">
                  <Wrench className="w-3.5 h-3.5 text-blue-400" />
                  <h4 className="text-xs font-semibold text-white">
                    Tool Executions ({detail.toolExecutions.length})
                  </h4>
                </div>
                {detail.toolExecutions.length === 0 ? (
                  <p className="text-xs text-slate-500">No external tool calls in this task.</p>
                ) : (
                  <div className="space-y-1.5 max-h-48 overflow-y-auto text-[11px] font-mono">
                    {detail.toolExecutions.map((te) => (
                      <div key={te.id} className="p-2 rounded bg-slate-900/70 border border-slate-800">
                        <div className="flex justify-between text-slate-200">
                          <span>{te.toolId}</span>
                          <span className="tabular-nums">
                            {te.status} · {te.durationMs}ms
                          </span>
                        </div>
                        {te.errorMessage && <div className="text-rose-300 mt-0.5">{te.errorMessage}</div>}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="p-4 rounded-xl bg-[#0D1528] border border-slate-800/80 space-y-2">
                <h4 className="text-xs font-semibold text-white">
                  Checkpoints ({detail.checkpoints.length}) & Handoffs ({detail.communications.length})
                </h4>
                <div className="space-y-1.5 max-h-48 overflow-y-auto text-[11px] font-mono">
                  {detail.communications.map((c) => (
                    <div key={c.id} className="p-2 rounded bg-slate-900/70 border border-slate-800 text-slate-300">
                      {c.fromAgentId} → {c.toAgentId} ({c.messageType})
                    </div>
                  ))}
                  {detail.checkpoints.map((cp) => (
                    <div key={cp.id} className="p-2 rounded bg-slate-900/50 border border-slate-800/60 text-slate-400">
                      Checkpoint {cp.id} · {new Date(cp.createdAt).toLocaleTimeString()}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
};
