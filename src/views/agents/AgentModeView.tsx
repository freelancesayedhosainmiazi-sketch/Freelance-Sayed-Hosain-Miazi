import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Bot,
  GitBranch,
  ShieldCheck,
  Sliders,
  Wrench,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import type {
  AgentProfile,
  AgentTaskRecord,
  AgentWorkforceAnalytics,
  ApprovalRequestRecord,
  ExecutionMode,
  ProjectWorkspace,
  ScheduledTaskRecord,
  ToolExecutionRecord,
  ToolRegistryEntry,
  WorkflowDefinition,
  WorkflowExecutionRecord,
} from '../../lib/agentTypes';
import type {
  HistoryConversationDetailResponse,
  HistoryMessageRecord,
} from '../../lib/historyTypes';
import type { AIModelConfig, AIUsageMode, SafeUser } from '../../lib/types';
import { SimpleChatView } from '../simple/SimpleChatView';
import { SimpleFilesView } from '../simple/SimpleFilesView';
import { SimpleTasksView } from '../simple/SimpleTasksView';
import { AgentDirectoryConfigTab } from './AgentDirectoryConfigTab';
import { ToolAnalyticsAdminTab } from './ToolAnalyticsAdminTab';
import { WorkflowBuilderTab } from './WorkflowBuilderTab';

type SimpleAgentTab = 'chat' | 'tasks' | 'files' | 'settings';
type AgentSettingsSection = 'execution' | 'agents' | 'tools-health' | 'workflows';

interface AgentModeViewProps {
  user: SafeUser | null;
  models: AIModelConfig[];
  aiUsageMode: AIUsageMode;
  selectedModel: string;
  onSelectModel: (modelId: string) => void;
  initialConversationId?: string;
  restoreNonce?: number;
  onWorkspaceMutated?: () => void;
}

export const AgentModeView: React.FC<AgentModeViewProps> = ({
  user,
  models,
  aiUsageMode,
  selectedModel,
  onSelectModel,
  initialConversationId,
  restoreNonce,
  onWorkspaceMutated,
}) => {
  const isAdmin = user?.role === 'Super Admin' || user?.role === 'Admin';
  const [activeTab, setActiveTab] = useState<SimpleAgentTab>('chat');
  const [settingsSection, setSettingsSection] = useState<AgentSettingsSection>('execution');
  const [defaultExecutionMode, setDefaultExecutionMode] =
    useState<ExecutionMode>('SUPERVISED_AGENT');

  const [projects, setProjects] = useState<ProjectWorkspace[]>([]);
  const [projectId, setProjectId] = useState<string>('proj-default-osbd');
  const [agents, setAgents] = useState<AgentProfile[]>([]);
  const [tasks, setTasks] = useState<AgentTaskRecord[]>([]);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [workflows, setWorkflows] = useState<WorkflowDefinition[]>([]);
  const [workflowExecs, setWorkflowExecs] = useState<WorkflowExecutionRecord[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequestRecord[]>([]);
  const [schedules, setSchedules] = useState<ScheduledTaskRecord[]>([]);
  const [tools, setTools] = useState<ToolRegistryEntry[]>([]);
  const [toolExecutions, setToolExecutions] = useState<ToolExecutionRecord[]>([]);
  const [analytics, setAnalytics] = useState<AgentWorkforceAnalytics | null>(null);
  const [restoredHistoryId, setRestoredHistoryId] = useState<string | null>(null);
  const [restoredMessages, setRestoredMessages] = useState<HistoryMessageRecord[]>([]);
  const [restoredTaskId, setRestoredTaskId] = useState<string | null>(null);
  const [projectUnavailableNotice, setProjectUnavailableNotice] = useState<string | null>(null);

  const loadAll = useCallback(
    async (targetProjectId = projectId) => {
      try {
        const [
          projRes,
          agentsRes,
          tasksRes,
          wfRes,
          apprRes,
          schedRes,
          toolsRes,
          analyticsRes,
        ] = await Promise.all([
          apiRequest<{ projects: ProjectWorkspace[] }>('/api/agents/projects'),
          apiRequest<{ agents: AgentProfile[] }>('/api/agents/agents'),
          apiRequest<{ tasks: AgentTaskRecord[] }>(
            `/api/agents/tasks?projectId=${targetProjectId}`
          ),
          apiRequest<{ workflows: WorkflowDefinition[]; executions: WorkflowExecutionRecord[] }>(
            `/api/agents/workflows?projectId=${targetProjectId}`
          ),
          apiRequest<{ approvals: ApprovalRequestRecord[] }>('/api/agents/approvals'),
          apiRequest<{ schedules: ScheduledTaskRecord[] }>(
            `/api/agents/schedules?projectId=${targetProjectId}`
          ),
          apiRequest<{ tools: ToolRegistryEntry[]; recentExecutions: ToolExecutionRecord[] }>(
            '/api/agents/tools'
          ),
          apiRequest<{ analytics: AgentWorkforceAnalytics }>('/api/agents/analytics'),
        ]);

        setProjects(projRes.projects);
        setAgents(agentsRes.agents);
        setTasks(tasksRes.tasks);
        setWorkflows(wfRes.workflows);
        setWorkflowExecs(wfRes.executions);
        setApprovals(apprRes.approvals);
        setSchedules(schedRes.schedules);
        setTools(toolsRes.tools);
        setToolExecutions(toolsRes.recentExecutions);
        setAnalytics(analyticsRes.analytics);
      } catch {
        // handled gracefully
      }
    },
    [projectId]
  );

  useEffect(() => {
    void loadAll(projectId);
  }, [projectId, loadAll]);

  useEffect(() => {
    if (!initialConversationId) return;
    let cancelled = false;
    apiRequest<HistoryConversationDetailResponse>(
      `/api/history/conversations/${initialConversationId}?msgLimit=80`
    )
      .then((res) => {
        if (cancelled) return;
        setActiveTab('chat');
        setRestoredHistoryId(res.conversation.id);
        setRestoredMessages(res.messages);
        const latestTask = res.linkedTasks?.[0]?.task || null;
        setRestoredTaskId(latestTask?.id || null);
        if (res.conversation.projectId) {
          if (res.projectAvailable) {
            setProjectId(res.conversation.projectId);
            setProjectUnavailableNotice(null);
          } else {
            setProjectUnavailableNotice(
              `Referenced project "${res.conversation.projectName || res.conversation.projectId}" is no longer available. Displaying archived conversation transcript.`
            );
          }
        } else {
          setProjectUnavailableNotice(null);
        }
      })
      .catch(() => {
        // leave current state intact if conversation fails to load
      });
    return () => {
      cancelled = true;
    };
  }, [initialConversationId, restoreNonce]);

  const handleRefresh = async (targetPid?: string) => {
    await loadAll(targetPid || projectId);
    onWorkspaceMutated?.();
  };

  const textModels = models.filter((m) => m.modality === 'text');
  const isFreeOnly = aiUsageMode === 'FREE_ONLY';

  return (
    <div className="space-y-4">
      {activeTab !== 'chat' && (
        <div className="max-w-5xl mx-auto px-2 sm:px-4">
          <button
            type="button"
            onClick={() => setActiveTab('chat')}
            className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-emerald-300 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Agent Chat</span>
          </button>
        </div>
      )}

      {/* 1. Chat (Clean Instruction -> Execution Workspace) */}
      {activeTab === 'chat' && (
        <SimpleChatView
          projectId={projectId}
          agents={agents}
          approvals={approvals}
          defaultExecutionMode={defaultExecutionMode}
          initialHistoryConversationId={restoredHistoryId}
          restoredMessages={restoredMessages}
          restoredTaskId={restoredTaskId}
          projectUnavailableNotice={projectUnavailableNotice}
          onStartNewSession={() => {
            setRestoredHistoryId(null);
            setRestoredMessages([]);
            setRestoredTaskId(null);
            setProjectUnavailableNotice(null);
          }}
          onRefreshWorkspace={handleRefresh}
          onOpenTaskInTasks={(tid) => {
            setSelectedTaskId(tid);
            setActiveTab('tasks');
          }}
          onOpenFiles={() => setActiveTab('files')}
        />
      )}

      {/* 2. Tasks */}
      {activeTab === 'tasks' && (
        <SimpleTasksView
          projectId={projectId}
          projects={projects}
          onSelectProject={setProjectId}
          tasks={tasks}
          agents={agents}
          workflows={workflows}
          workflowExecs={workflowExecs}
          approvals={approvals}
          schedules={schedules}
          selectedTaskId={selectedTaskId}
          onSelectTask={setSelectedTaskId}
          onRefresh={() => handleRefresh(projectId)}
        />
      )}

      {/* 3. Files */}
      {activeTab === 'files' && (
        <SimpleFilesView
          projectId={projectId}
          projects={projects}
          onSelectProject={setProjectId}
        />
      )}

      {/* 4. Settings (Agents, Permissions, Tool Registry, Model & Execution Defaults, Workflows, System Health) */}
      {activeTab === 'settings' && (
        <div className="max-w-5xl mx-auto w-full py-4 sm:py-6 px-2 sm:px-4 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-semibold text-white">
                Agent Workspace Settings
              </h2>
              <p className="text-xs text-slate-400">
                Configure Master & specialist agents, permissions, tools, models, workflows, and health.
              </p>
            </div>

            <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#0D1528] border border-slate-800">
              {[
                { id: 'execution' as const, label: 'Models & Execution', icon: Sliders },
                { id: 'agents' as const, label: `Agents (${agents.length})`, icon: Bot },
                { id: 'tools-health' as const, label: 'Tools & Health', icon: Wrench },
                { id: 'workflows' as const, label: `Workflows (${workflows.length})`, icon: GitBranch },
              ].map((sec) => {
                const Icon = sec.icon;
                const active = settingsSection === sec.id;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => setSettingsSection(sec.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                      active
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{sec.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {settingsSection === 'execution' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Model Configuration */}
              <div className="p-5 rounded-2xl bg-[#0D1528] border border-slate-800/80 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-white">Model Configuration</h3>
                  <span className="text-[11px] font-mono text-emerald-400">{aiUsageMode}</span>
                </div>
                <p className="text-xs text-slate-400">
                  Select the default free-tier Gemini model used by Agent Workspace orchestration.
                </p>
                <div className="space-y-2 pt-1">
                  {textModels.map((m) => {
                    const blocked = !m.enabled || (isFreeOnly && m.tier === 'paid');
                    return (
                      <button
                        key={m.id}
                        type="button"
                        disabled={blocked}
                        onClick={() => {
                          if (!blocked) onSelectModel(m.id);
                        }}
                        className={`w-full p-3.5 rounded-xl border text-left transition-colors ${
                          blocked
                            ? 'bg-slate-900/35 border-slate-800/60 opacity-50 cursor-not-allowed'
                            : selectedModel === m.id
                              ? 'bg-emerald-600/15 border-emerald-500/50'
                              : 'bg-slate-900/60 border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-white">{m.displayName}</span>
                          <span
                            className={`text-[11px] font-mono ${
                              m.tier === 'paid' ? 'text-amber-300' : 'text-emerald-300'
                            }`}
                          >
                            {m.tier === 'paid' ? 'Blocked (Paid)' : 'Free Tier'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-400 mt-0.5">{m.description}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Execution Settings & Safety Guard */}
              <div className="p-5 rounded-2xl bg-[#0D1528] border border-slate-800/80 space-y-4 h-fit">
                <div>
                  <h3 className="text-sm font-semibold text-white">Execution Settings</h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Default behavior when submitting instructions in Agent Chat.
                  </p>
                </div>

                <div className="space-y-2">
                  {[
                    {
                      mode: 'SUPERVISED_AGENT' as const,
                      title: 'Auto (Supervised)',
                      desc: 'Plans and executes safe steps automatically; pauses for Human Approval on sensitive or external actions.',
                    },
                    {
                      mode: 'ASSISTANT' as const,
                      title: 'Plan & Confirm',
                      desc: 'Generates a step-by-step plan first so you can review or edit before execution.',
                    },
                    {
                      mode: 'AUTONOMOUS' as const,
                      title: 'Autonomous',
                      desc: 'Runs multi-step research, data, and file tasks automatically within strict FREE_ONLY limits.',
                    },
                  ].map((opt) => (
                    <button
                      key={opt.mode}
                      type="button"
                      onClick={() => setDefaultExecutionMode(opt.mode)}
                      className={`w-full p-3.5 rounded-xl border text-left transition-colors ${
                        defaultExecutionMode === opt.mode
                          ? 'bg-emerald-600/15 border-emerald-500/50'
                          : 'bg-slate-900/60 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <div className="text-xs font-semibold text-white">{opt.title}</div>
                      <p className="text-[11px] text-slate-400 mt-0.5">{opt.desc}</p>
                    </button>
                  ))}
                </div>

                <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-start gap-2.5 text-xs text-emerald-200">
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span>
                    Cost Protection Active: Paid models and paid tools remain blocked in {aiUsageMode} mode.
                  </span>
                </div>
              </div>
            </div>
          )}

          {settingsSection === 'agents' && (
            <AgentDirectoryConfigTab
              agents={agents}
              tools={tools}
              isAdmin={isAdmin}
              onAgentsChanged={() => void handleRefresh(projectId)}
            />
          )}

          {settingsSection === 'tools-health' && (
            <ToolAnalyticsAdminTab
              tools={tools}
              recentExecutions={toolExecutions}
              analytics={analytics}
              isAdmin={isAdmin}
              onRefresh={() => void handleRefresh(projectId)}
            />
          )}

          {settingsSection === 'workflows' && (
            <WorkflowBuilderTab
              projectId={projectId}
              agents={agents}
              workflows={workflows}
              executions={workflowExecs}
              onWorkflowsChanged={() => void handleRefresh(projectId)}
            />
          )}
        </div>
      )}
    </div>
  );
};
