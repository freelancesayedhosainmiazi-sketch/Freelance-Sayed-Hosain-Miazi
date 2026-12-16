import React, { useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Pause,
  Play,
  Plus,
  ShieldAlert,
  Trash2,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import type {
  AgentProfile,
  ApprovalRequestRecord,
  ExecutionMode,
  ScheduledTaskRecord,
  ScheduleType,
  WorkflowDefinition,
} from '../../lib/agentTypes';

interface ApprovalsSchedulerTabProps {
  projectId: string;
  agents: AgentProfile[];
  workflows: WorkflowDefinition[];
  approvals: ApprovalRequestRecord[];
  schedules: ScheduledTaskRecord[];
  onRefresh: () => void;
}

export const ApprovalsSchedulerTab: React.FC<ApprovalsSchedulerTabProps> = ({
  projectId,
  agents,
  workflows,
  approvals,
  schedules,
  onRefresh,
}) => {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [noteById, setNoteById] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<string | null>(null);

  // Schedule creator form
  const [schedName, setSchedName] = useState('');
  const [schedPrompt, setSchedPrompt] = useState('');
  const [schedAgentId, setSchedAgentId] = useState('agent-master');
  const [schedWorkflowId, setSchedWorkflowId] = useState('');
  const [schedType, setSchedType] = useState<ScheduleType>('daily');
  const [schedInterval, setSchedInterval] = useState('60m');
  const [schedTimezone, setSchedTimezone] = useState(
    Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  );
  const [schedMode, setSchedMode] = useState<ExecutionMode>('SUPERVISED_AGENT');

  const handleDecision = async (
    approvalId: string,
    decision: 'approved' | 'rejected' | 'changes_requested'
  ) => {
    setBusyId(approvalId);
    setFeedback(null);
    try {
      await apiRequest(`/api/agents/approvals/${approvalId}/decide`, {
        method: 'POST',
        body: { decision, note: noteById[approvalId] || '' },
      });
      setFeedback(`Decision "${decision}" recorded for ${approvalId}.`);
      onRefresh();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Approval decision failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!schedName.trim() || !schedPrompt.trim()) return;
    setBusyId('create-sched');
    setFeedback(null);
    try {
      await apiRequest('/api/agents/schedules', {
        method: 'POST',
        body: {
          projectId,
          name: schedName,
          prompt: schedPrompt,
          agentId: schedAgentId,
          workflowId: schedWorkflowId || null,
          executionMode: schedMode,
          scheduleType: schedType,
          cronOrInterval: schedInterval,
          timezone: schedTimezone,
        },
      });
      setSchedName('');
      setSchedPrompt('');
      setFeedback('Recurring schedule saved to SQLite queue.');
      onRefresh();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to create schedule.');
    } finally {
      setBusyId(null);
    }
  };

  const toggleSchedule = async (s: ScheduledTaskRecord) => {
    const nextStatus = s.status === 'active' ? 'paused' : 'active';
    await apiRequest(`/api/agents/schedules/${s.id}`, {
      method: 'PATCH',
      body: { status: nextStatus },
    });
    onRefresh();
  };

  const runScheduleNow = async (s: ScheduledTaskRecord) => {
    setBusyId(s.id);
    try {
      await apiRequest(`/api/agents/schedules/${s.id}/run-now`, { method: 'POST' });
      onRefresh();
    } finally {
      setBusyId(null);
    }
  };

  const deleteSchedule = async (id: string) => {
    await apiRequest(`/api/agents/schedules/${id}`, { method: 'DELETE' });
    onRefresh();
  };

  return (
    <div className="space-y-5">
      {feedback && (
        <div className="p-3 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-200">
          {feedback}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left 6 Cols: Human Approval Center */}
        <div className="lg:col-span-6 p-4 rounded-xl bg-[#0D1528] border border-slate-800/80 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-400" />
              <h3 className="text-sm font-semibold text-white">Human Approval Center</h3>
            </div>
            <span className="text-xs font-mono text-slate-400 tabular-nums">
              {approvals.filter((a) => a.status === 'pending').length} pending
            </span>
          </div>

          {approvals.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              No approval requests have been triggered yet.
            </div>
          ) : (
            <div className="space-y-3 max-h-[580px] overflow-y-auto">
              {approvals.map((a) => (
                <div
                  key={a.id}
                  className={`p-3.5 rounded-xl border space-y-2.5 ${
                    a.status === 'pending'
                      ? 'bg-amber-500/10 border-amber-500/30'
                      : 'bg-slate-900/60 border-slate-800'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-white">{a.actionTitle}</div>
                    <span className="text-[11px] font-mono text-slate-300">
                      {a.status} · risk={a.riskLevel}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300">{a.expectedImpact}</p>
                  <pre className="p-2.5 rounded-lg bg-[#070B14] border border-slate-800 text-[10.5px] font-mono text-slate-300 overflow-x-auto">
                    {JSON.stringify(a.exactParameters, null, 2)}
                  </pre>
                  <div className="text-[10.5px] font-mono text-slate-500">
                    {a.id} · Expires {new Date(a.expiresAt).toLocaleString()}
                  </div>

                  {a.status === 'pending' ? (
                    <div className="space-y-2 pt-1">
                      <input
                        type="text"
                        placeholder="Operator review note (optional)"
                        value={noteById[a.id] || ''}
                        onChange={(e) => setNoteById({ ...noteById, [a.id]: e.target.value })}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-white"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={busyId === a.id}
                          onClick={() => handleDecision(a.id, 'approved')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Approve Exact Action</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyId === a.id}
                          onClick={() => handleDecision(a.id, 'changes_requested')}
                          className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
                        >
                          Request Changes
                        </button>
                        <button
                          type="button"
                          disabled={busyId === a.id}
                          onClick={() => handleDecision(a.id, 'rejected')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/15 border border-rose-500/30 text-xs text-rose-200"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Reject</span>
                        </button>
                      </div>
                    </div>
                  ) : a.decision ? (
                    <div className="text-[11px] text-slate-400">
                      Decided by {a.decision.decidedByName} ({a.decision.decision})
                      {a.decision.note ? `: ${a.decision.note}` : ''}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right 6 Cols: Agent Scheduler */}
        <div className="lg:col-span-6 space-y-4">
          <form
            onSubmit={handleCreateSchedule}
            className="p-4 rounded-xl bg-[#0D1528] border border-slate-800/80 space-y-3"
          >
            <div className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-blue-400" />
              <h3 className="text-sm font-semibold text-white">Create Scheduled Automation</h3>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={schedName}
                onChange={(e) => setSchedName(e.target.value)}
                placeholder="Schedule name..."
                className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white"
              />
              <select
                value={schedType}
                onChange={(e) => setSchedType(e.target.value as ScheduleType)}
                className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white"
              >
                <option value="one-time">One-Time</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
                <option value="custom">Custom Interval</option>
              </select>
            </div>

            <textarea
              rows={2}
              value={schedPrompt}
              onChange={(e) => setSchedPrompt(e.target.value)}
              placeholder="Task prompt to run on schedule..."
              className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white"
            />

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <select
                value={schedAgentId}
                onChange={(e) => setSchedAgentId(e.target.value)}
                className="px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white"
              >
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              <select
                value={schedWorkflowId}
                onChange={(e) => setSchedWorkflowId(e.target.value)}
                className="px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white"
              >
                <option value="">Master Agent Plan</option>
                {workflows.map((w) => (
                  <option key={w.id} value={w.id}>
                    Workflow: {w.name}
                  </option>
                ))}
              </select>
              <select
                value={schedMode}
                onChange={(e) => setSchedMode(e.target.value as ExecutionMode)}
                className="px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white"
              >
                <option value="SUPERVISED_AGENT">Supervised Agent</option>
                <option value="AUTONOMOUS">Autonomous</option>
                <option value="ASSISTANT">Assistant</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <input
                type="text"
                value={schedInterval}
                onChange={(e) => setSchedInterval(e.target.value)}
                placeholder="Interval (e.g. 60m, 2h)"
                className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white font-mono"
              />
              <input
                type="text"
                value={schedTimezone}
                onChange={(e) => setSchedTimezone(e.target.value)}
                placeholder="Timezone (UTC)"
                className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white font-mono"
              />
            </div>

            <button
              type="submit"
              disabled={busyId === 'create-sched'}
              className="inline-flex items-center justify-center gap-1.5 w-full py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Save Schedule</span>
            </button>
          </form>

          <div className="p-4 rounded-xl bg-[#0D1528] border border-slate-800/80 space-y-3">
            <h4 className="text-xs font-semibold text-white">
              Scheduled Jobs ({schedules.length})
            </h4>
            {schedules.length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-6">
                No scheduled automations configured.
              </p>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {schedules.map((s) => (
                  <div
                    key={s.id}
                    className="p-3 rounded-lg bg-slate-900/75 border border-slate-800 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white truncate">{s.name}</div>
                      <div className="text-[11px] font-mono text-slate-400 mt-0.5 tabular-nums">
                        {s.scheduleType} ({s.timezone}) · {s.status} · runs={s.runCount}
                      </div>
                      <div className="text-[10.5px] font-mono text-slate-500 mt-0.5">
                        Next: {new Date(s.nextRunAt).toLocaleString()}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={busyId === s.id}
                        onClick={() => runScheduleNow(s)}
                        className="px-2 py-1 rounded bg-blue-600/20 border border-blue-500/30 text-[11px] text-blue-200"
                      >
                        Run Now
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleSchedule(s)}
                        className="p-1.5 rounded bg-slate-800 text-slate-300"
                        aria-label={s.status === 'active' ? 'Pause schedule' : 'Resume schedule'}
                      >
                        {s.status === 'active' ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteSchedule(s.id)}
                        className="p-1.5 rounded bg-rose-500/10 text-rose-300"
                        aria-label="Delete schedule"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
