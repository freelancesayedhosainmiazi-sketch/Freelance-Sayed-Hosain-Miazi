import React from 'react';
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  Clock,
  FileText,
  Layers,
  ShieldAlert,
  Wrench,
} from 'lucide-react';
import type {
  AgentMessageRecord,
  AgentNotification,
  AgentProfile,
  AgentSessionRecord,
  AgentTaskRecord,
  AgentWorkforceAnalytics,
  ApprovalRequestRecord,
} from '../../lib/agentTypes';
import { MarkdownRenderer } from '../../components/MarkdownRenderer';

interface CommandDashboardTabProps {
  analytics: AgentWorkforceAnalytics | null;
  agents: AgentProfile[];
  tasks: AgentTaskRecord[];
  approvals: ApprovalRequestRecord[];
  notifications: AgentNotification[];
  sessions: AgentSessionRecord[];
  activeSessionId: string | null;
  messages: AgentMessageRecord[];
  onSelectSession: (sessionId: string) => void;
  onOpenTask: (taskId: string) => void;
  onOpenTab: (tab: 'tasks' | 'agents' | 'workflows' | 'research' | 'approvals' | 'analytics') => void;
  onQuickPrompt: (prompt: string, agentId?: string) => void;
  onMarkNotificationRead: (id: string) => void;
}

const STARTER_PROMPTS = [
  {
    title: 'Multi-Agent Market Brief',
    prompt: 'Research current enterprise AI agent orchestration trends, analyze market positioning, and export a verified Markdown brief.',
    agentId: 'agent-master',
  },
  {
    title: 'Project Dataset Statistical Audit',
    prompt: 'Inspect uploaded project files and run statistical data analysis with summary findings and risks.',
    agentId: 'agent-data',
  },
  {
    title: 'Educational FX Research Summary',
    prompt: 'Inspect historical EUR/USD candles and stream health in Quotex Research Lab strictly for educational uncertainty analysis.',
    agentId: 'agent-trading-research',
  },
];

export const CommandDashboardTab: React.FC<CommandDashboardTabProps> = ({
  analytics,
  agents,
  tasks,
  approvals,
  notifications,
  sessions,
  activeSessionId,
  messages,
  onSelectSession,
  onOpenTask,
  onOpenTab,
  onQuickPrompt,
  onMarkNotificationRead,
}) => {
  const pendingApprovals = approvals.filter((a) => a.status === 'pending');

  return (
    <div className="space-y-5">
      {/* KPI Metrics Row (Strictly from SQLite DB) */}
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3">
        {[
          {
            label: 'Total Tasks',
            value: analytics?.totalTasks ?? tasks.length,
            sub: `${analytics?.completedTasks ?? 0} completed`,
            onClick: () => onOpenTab('tasks'),
          },
          {
            label: 'Active Agents',
            value: agents.filter((a) => a.active).length,
            sub: `${agents.length} total configured`,
            onClick: () => onOpenTab('agents'),
          },
          {
            label: 'Pending Approvals',
            value: pendingApprovals.length,
            sub: pendingApprovals.length > 0 ? 'Requires operator review' : 'Queue clear',
            highlight: pendingApprovals.length > 0 ? 'text-amber-300' : 'text-emerald-300',
            onClick: () => onOpenTab('approvals'),
          },
          {
            label: 'Active Workflows',
            value: analytics?.activeWorkflows ?? 0,
            sub: 'DAG templates & custom',
            onClick: () => onOpenTab('workflows'),
          },
          {
            label: 'Tool Executions',
            value: analytics?.toolExecutionsCount ?? 0,
            sub: `${analytics?.activeSchedules ?? 0} active schedules`,
            onClick: () => onOpenTab('analytics'),
          },
          {
            label: 'Tokens Used',
            value: (analytics?.totalTokens ?? 0).toLocaleString(),
            sub: `Avg ${analytics?.avgTaskDurationMs ?? 0}ms`,
            onClick: () => onOpenTab('analytics'),
          },
        ].map((kpi) => (
          <button
            key={kpi.label}
            type="button"
            onClick={kpi.onClick}
            className="text-left p-4 rounded-xl bg-[#0D1528] border border-slate-800/80 hover:border-slate-700 transition-colors"
          >
            <div className="text-[11.5px] font-medium text-slate-400">{kpi.label}</div>
            <div
              className={`mt-1.5 font-display text-xl font-bold tabular-nums ${
                kpi.highlight || 'text-white'
              }`}
            >
              {kpi.value}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 tabular-nums truncate">{kpi.sub}</div>
          </button>
        ))}
      </div>

      {/* Pending Human Approval Alert Strip */}
      {pendingApprovals.length > 0 && (
        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-semibold text-amber-100">
                {pendingApprovals.length} Action{pendingApprovals.length > 1 ? 's' : ''} Waiting for Human Approval
              </div>
              <p className="text-xs text-amber-200/80 mt-0.5">
                {pendingApprovals[0].actionTitle} · Risk: {pendingApprovals[0].riskLevel}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onOpenTab('approvals')}
            className="px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold whitespace-nowrap shrink-0"
          >
            Review Approvals
          </button>
        </div>
      )}

      {/* Main Two-Column Grid: Agent Session Thread + Live Activity/Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left 7 Cols: Interactive Agent Command Conversation */}
        <div className="lg:col-span-7 rounded-xl bg-[#0D1528] border border-slate-800/80 flex flex-col min-h-[420px]">
          <div className="px-4 py-3 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bot className="w-4 h-4 text-blue-400" />
              <h3 className="text-sm font-semibold text-white">Agent Command Transcript</h3>
            </div>
            {sessions.length > 0 && (
              <select
                value={activeSessionId || ''}
                onChange={(e) => onSelectSession(e.target.value)}
                aria-label="Select command session"
                className="bg-slate-900 border border-slate-700/80 rounded-lg px-2.5 py-1 text-xs text-slate-200 max-w-[220px]"
              >
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex-1 p-4 space-y-3 overflow-y-auto max-h-[480px]">
            {messages.length === 0 ? (
              <div className="py-8 space-y-5">
                <div className="text-center max-w-md mx-auto">
                  <div className="text-sm font-semibold text-white">
                    Ready for Multi-Agent Execution
                  </div>
                  <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                    Submit an objective in the command bar above or launch a starter run below. Every step, tool call, approval, and artifact is persisted to SQLite.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {STARTER_PROMPTS.map((sp) => (
                    <button
                      key={sp.title}
                      type="button"
                      onClick={() => onQuickPrompt(sp.prompt, sp.agentId)}
                      className="text-left p-3 rounded-xl bg-slate-900/80 border border-slate-800 hover:border-blue-500/40 transition-colors"
                    >
                      <div className="text-xs font-semibold text-white">{sp.title}</div>
                      <p className="text-[11px] text-slate-400 mt-1 line-clamp-3">{sp.prompt}</p>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((m) => (
                <div
                  key={m.id}
                  className={`p-3.5 rounded-xl border ${
                    m.role === 'user'
                      ? 'bg-blue-600/10 border-blue-500/25 ml-4 sm:ml-10'
                      : 'bg-slate-900/75 border-slate-800 mr-2 sm:mr-6'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400 mb-1.5">
                    <span className="font-medium text-slate-300">
                      {m.role === 'user' ? 'Operator' : m.agentId || 'Master Agent'}
                    </span>
                    <span className="font-mono tabular-nums">
                      {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  <div className="text-xs text-slate-100 leading-relaxed">
                    <MarkdownRenderer content={m.content} />
                  </div>
                  {m.taskId && (
                    <button
                      type="button"
                      onClick={() => onOpenTask(m.taskId!)}
                      className="mt-2 inline-flex items-center gap-1.5 text-[11.5px] font-medium text-blue-400 hover:text-blue-300"
                    >
                      <span>Inspect Task Execution & Steps</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>

        {/* Right 5 Cols: Recent Tasks + Notifications */}
        <div className="lg:col-span-5 space-y-4">
          {/* Recent Tasks */}
          <div className="rounded-xl bg-[#0D1528] border border-slate-800/80 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-indigo-400" />
                <h3 className="text-sm font-semibold text-white">Recent Agent Tasks</h3>
              </div>
              <button
                type="button"
                onClick={() => onOpenTab('tasks')}
                className="text-xs text-blue-400 hover:text-blue-300 font-medium"
              >
                View All
              </button>
            </div>

            {tasks.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500">
                No agent tasks recorded in this project yet.
              </div>
            ) : (
              <div className="divide-y divide-slate-800/70">
                {tasks.slice(0, 6).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onOpenTask(t.id)}
                    className="w-full py-2.5 text-left flex items-center justify-between gap-3 hover:bg-slate-900/40 px-1.5 rounded-lg transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-white truncate">{t.title}</div>
                      <div className="text-[11px] text-slate-400 mt-0.5 font-mono tabular-nums truncate">
                        {t.status} · {t.executionMode} · {t.progressPct}%
                      </div>
                    </div>
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        t.status === 'Completed'
                          ? 'bg-emerald-400'
                          : t.status === 'Failed'
                          ? 'bg-rose-400'
                          : t.status === 'Pending Approval'
                          ? 'bg-amber-400'
                          : 'bg-blue-400'
                      }`}
                    />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Notifications & Workforce Roster Shortcut */}
          <div className="rounded-xl bg-[#0D1528] border border-slate-800/80 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-emerald-400" />
                <h3 className="text-sm font-semibold text-white">Notifications & Alerts</h3>
              </div>
              <button
                type="button"
                onClick={() => onOpenTab('approvals')}
                className="text-xs text-slate-400 hover:text-slate-200"
              >
                Scheduler
              </button>
            </div>

            {notifications.length === 0 ? (
              <div className="py-4 text-xs text-slate-500 text-center">
                No notifications yet.
              </div>
            ) : (
              <div className="space-y-2 max-h-52 overflow-y-auto">
                {notifications.slice(0, 5).map((n) => (
                  <div
                    key={n.id}
                    className={`p-2.5 rounded-lg border text-xs ${
                      n.readAt
                        ? 'bg-slate-900/40 border-slate-800/70 text-slate-400'
                        : 'bg-slate-900/90 border-slate-700/80 text-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold truncate">{n.title}</span>
                      {!n.readAt && (
                        <button
                          type="button"
                          onClick={() => onMarkNotificationRead(n.id)}
                          className="text-[11px] text-blue-400 hover:text-blue-300 shrink-0"
                        >
                          Mark read
                        </button>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5 line-clamp-2">{n.body}</p>
                  </div>
                ))}
              </div>
            )}

            <div className="pt-2 border-t border-slate-800/80 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onOpenTab('workflows')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700/80 text-xs text-slate-200 hover:border-slate-600"
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-blue-400" />
                <span>Workflow Builder</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenTab('research')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700/80 text-xs text-slate-200 hover:border-slate-600"
              >
                <FileText className="w-3.5 h-3.5 text-indigo-400" />
                <span>Files & Research</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenTab('analytics')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700/80 text-xs text-slate-200 hover:border-slate-600"
              >
                <Wrench className="w-3.5 h-3.5 text-emerald-400" />
                <span>Tool Registry</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
