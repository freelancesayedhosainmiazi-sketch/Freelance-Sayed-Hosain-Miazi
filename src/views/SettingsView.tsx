import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Bot,
  CheckCircle2,
  Clock,
  CreditCard,
  FolderOpen,
  GitBranch,
  Lock,
  Shield,
  ShieldCheck,
  Sliders,
  Sparkles,
  User,
  Wrench,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import type {
  AgentProfile,
  AgentTaskRecord,
  AgentWorkforceAnalytics,
  ApprovalRequestRecord,
  ProjectWorkspace,
  ScheduledTaskRecord,
  ToolExecutionRecord,
  ToolRegistryEntry,
  WorkflowDefinition,
  WorkflowExecutionRecord,
} from '../lib/agentTypes';
import type {
  AIModelConfig,
  AIUsageMode,
  DashboardOverviewData,
  NavSection,
  ProviderHealth,
  SafeUser,
} from '../lib/types';
import { AdminView } from './AdminView';
import { HistoryView } from './HistoryView';
import { UsageBillingView } from './UsageBillingView';
import { AgentDirectoryConfigTab } from './agents/AgentDirectoryConfigTab';
import { ApprovalsSchedulerTab } from './agents/ApprovalsSchedulerTab';
import { ResearchBrowserFilesTab } from './agents/ResearchBrowserFilesTab';
import { TaskManagerTab } from './agents/TaskManagerTab';
import { ToolAnalyticsAdminTab } from './agents/ToolAnalyticsAdminTab';
import { WorkflowBuilderTab } from './agents/WorkflowBuilderTab';

export type UnifiedSettingsTab =
  | 'general'
  | 'history'
  | 'usage'
  | 'agents'
  | 'admin';

type AdminSubSection = Extract<
  NavSection,
  'admin-panel' | 'admin-free-services' | 'admin-team' | 'admin-providers' | 'admin-analytics'
>;

interface SettingsViewProps {
  user: SafeUser | null;
  aiUsageMode: AIUsageMode;
  models: AIModelConfig[];
  selectedModel: string;
  onSelectModel: (modelId: string) => void;
  providerHealth: ProviderHealth | null;
  overview: DashboardOverviewData | null;
  activeSection: NavSection;
  authLocked: boolean;
  onOpenAuthModal: (mode: 'signin' | 'claim' | 'invite') => void;
  onNavigate: (section: NavSection, targetId?: string) => void;
  onDataMutated: () => void;
}

function sectionToSettingsTab(sec: NavSection): UnifiedSettingsTab {
  if (sec === 'history') return 'history';
  if (sec === 'usage') return 'usage';
  if (sec.startsWith('admin-')) return 'admin';
  return 'general';
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  user,
  aiUsageMode,
  models,
  selectedModel,
  onSelectModel,
  providerHealth,
  overview,
  activeSection,
  authLocked,
  onOpenAuthModal,
  onNavigate,
  onDataMutated,
}) => {
  const isAdmin = user?.role === 'Super Admin' || user?.role === 'Admin';
  const [tab, setTab] = useState<UnifiedSettingsTab>(() => sectionToSettingsTab(activeSection));
  const [adminSubSection, setAdminSubSection] = useState<AdminSubSection>(
    activeSection.startsWith('admin-') ? (activeSection as AdminSubSection) : 'admin-panel'
  );

  // Sync tab when user navigates directly to history, usage, admin-*, or settings
  useEffect(() => {
    setTab(sectionToSettingsTab(activeSection));
    if (activeSection.startsWith('admin-')) {
      setAdminSubSection(activeSection as AdminSubSection);
    }
  }, [activeSection]);

  // Agent & Workforce management state (loaded on demand when Agents tab opens)
  const [agentSubTab, setAgentSubTab] = useState<
    'agents' | 'tasks' | 'files' | 'workflows' | 'approvals' | 'tools'
  >('agents');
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

  const loadAgentSettingsData = useCallback(
    async (pid = projectId) => {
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
          apiRequest<{ tasks: AgentTaskRecord[] }>(`/api/agents/tasks?projectId=${pid}`),
          apiRequest<{ workflows: WorkflowDefinition[]; executions: WorkflowExecutionRecord[] }>(
            `/api/agents/workflows?projectId=${pid}`
          ),
          apiRequest<{ approvals: ApprovalRequestRecord[] }>('/api/agents/approvals'),
          apiRequest<{ schedules: ScheduledTaskRecord[] }>(
            `/api/agents/schedules?projectId=${pid}`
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
    if (tab === 'agents') {
      void loadAgentSettingsData(projectId);
    }
  }, [tab, projectId, loadAgentSettingsData]);

  const textModels = models.filter((m) => m.modality === 'text');
  const isFreeOnly = aiUsageMode === 'FREE_ONLY';

  const topTabs: Array<{
    id: UnifiedSettingsTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'general', label: 'General & Security', icon: Sliders },
    { id: 'history', label: 'History', icon: Clock },
    { id: 'usage', label: 'Usage & Billing', icon: CreditCard },
    { id: 'agents', label: 'Agents, Tasks & Files', icon: Bot },
    { id: 'admin', label: 'Admin Panel', icon: Shield },
  ];

  return (
    <div className="space-y-5 pb-6">
      {/* Unified Settings Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold text-white">Settings & Control Center</h2>
          <p className="text-xs text-slate-400">
            Account, history, usage & billing, agent configuration, team management, provider controls, and analytics.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 rounded-2xl bg-[#0D1528] border border-slate-800/80">
          {topTabs.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium transition-colors ${
                  active
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 1. General & Security */}
      {tab === 'general' && (
        <div className="max-w-4xl space-y-5">
          {/* Profile */}
          <section className="osbd-panel rounded-2xl p-4 sm:p-6 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
                <User className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="font-display text-base font-bold text-white">Team Member Profile</h3>
                <p className="text-xs text-slate-400">
                  OSBD Digital Agency private workspace identity
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 pt-2 text-sm">
              <div className="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800">
                <div className="text-[11px] text-slate-500">Full Name</div>
                <div className="text-white font-medium mt-0.5 truncate">
                  {user?.name || 'OSBD Team'}
                </div>
              </div>
              <div className="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800">
                <div className="text-[11px] text-slate-500">Work Email</div>
                <div className="text-white font-mono text-xs mt-1 break-all">
                  {user?.email || 'admin@osbd.agency'}
                </div>
              </div>
              <div className="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800">
                <div className="text-[11px] text-slate-500">Assigned Role</div>
                <div className="text-emerald-300 font-medium mt-0.5">
                  {user?.role || 'Super Admin'}
                </div>
              </div>
              <div className="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800">
                <div className="text-[11px] text-slate-500">Title</div>
                <div className="text-slate-200 mt-0.5">
                  {user?.title || 'Lead AI Architect'}
                </div>
              </div>
            </div>
          </section>

          {/* Default Model Preference */}
          <section className="osbd-panel rounded-2xl p-4 sm:p-6 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-300 shrink-0">
                <Sparkles className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="font-display text-base font-bold text-white">
                  Default Workspace Model
                </h3>
                <p className="text-xs text-slate-400">
                  Select the active free-tier Google Gemini model used across AI Chat, Coding Studio, Image Analysis, and Agent Workspace.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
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
                    className={`p-4 rounded-xl border text-left transition-colors ${
                      blocked
                        ? 'bg-slate-900/35 border-slate-800/60 opacity-55 cursor-not-allowed'
                        : selectedModel === m.id
                          ? 'bg-emerald-600/20 border-emerald-500/50'
                          : 'bg-slate-900/60 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-white">{m.displayName}</span>
                      <span
                        className={`text-[11px] font-mono ${
                          m.tier === 'paid' ? 'text-amber-300' : 'text-emerald-300'
                        }`}
                      >
                        {m.tier === 'paid'
                          ? 'Blocked (Paid)'
                          : m.enabled
                            ? 'Free Tier'
                            : 'Disabled'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 mt-1">{m.description}</p>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Cost Protection Lock */}
          <section className="osbd-panel rounded-2xl p-4 sm:p-6 space-y-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="font-display text-base font-bold text-white">
                  Free-First Cost Protection ({aiUsageMode})
                </h3>
                <p className="text-xs text-slate-400">
                  Global policy preventing paid API calls, automatic upgrades, or unexpected billing.
                </p>
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800 text-xs text-slate-300 leading-relaxed">
              All paid models remain locked and disabled. Paid upgrades remain disabled unless deliberately changed by a Super Admin.
            </div>
          </section>

          {/* Security & Access Controls */}
          <section className="osbd-panel rounded-2xl p-4 sm:p-6 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
                <Shield className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="font-display text-base font-bold text-white">
                  Security & Private Access
                </h3>
                <p className="text-xs text-slate-400">
                  Invite-only access control, server-side API proxy, and session verification.
                </p>
              </div>
            </div>

            <div className="space-y-2.5 text-xs text-slate-300">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3.5 rounded-xl bg-slate-900/70 border border-slate-800">
                <div className="flex items-start sm:items-center gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5 sm:mt-0" />
                  <span>
                    Google Gemini API keys stay strictly on the server (
                    {providerHealth?.status || 'Checking'})
                  </span>
                </div>
                <span className="font-mono text-slate-500 pl-6 sm:pl-0 shrink-0">Server-only</span>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-slate-900/70 border border-slate-800">
                <div className="flex items-start sm:items-center gap-2.5">
                  <Lock className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5 sm:mt-0" />
                  <div>
                    <div className="text-slate-200 font-medium">
                      Workspace Lock:{' '}
                      {authLocked ? 'Private Sign-In Enforced' : 'Preview Session Open'}
                    </div>
                    <div className="text-slate-500 mt-0.5">
                      {authLocked
                        ? 'Only invited OSBD team accounts with valid credentials can access this workspace.'
                        : 'Claim a Super Admin password or configure OSBD_ADMIN_PASSCODE in Secrets before sharing.'}
                    </div>
                  </div>
                </div>
                {!authLocked && (
                  <button
                    type="button"
                    onClick={() => onOpenAuthModal('claim')}
                    className="px-3.5 min-h-[40px] py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shrink-0 self-start sm:self-center"
                  >
                    Set Admin Password
                  </button>
                )}
              </div>
            </div>
          </section>
        </div>
      )}

      {/* 2. History */}
      {tab === 'history' && <HistoryView user={user} onNavigate={onNavigate} />}

      {/* 3. Usage & Billing */}
      {tab === 'usage' && <UsageBillingView overview={overview} />}

      {/* 4. Agents, Tasks, Files, Workflows, Approvals & Tools */}
      {tab === 'agents' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#0D1528] border border-slate-800">
              {[
                { id: 'agents' as const, label: `Agents (${agents.length})`, icon: Bot },
                { id: 'tasks' as const, label: `Tasks (${tasks.length})`, icon: Activity },
                { id: 'files' as const, label: 'Files & Memory', icon: FolderOpen },
                { id: 'workflows' as const, label: 'Workflows', icon: GitBranch },
                { id: 'approvals' as const, label: 'Approvals & Schedules', icon: ShieldCheck },
                { id: 'tools' as const, label: 'Tools & Health', icon: Wrench },
              ].map((st) => {
                const Icon = st.icon;
                const active = agentSubTab === st.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setAgentSubTab(st.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                      active
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{st.label}</span>
                  </button>
                );
              })}
            </div>

            {projects.length > 0 && (
              <select
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                aria-label="Select agent project"
                className="bg-[#0D1528] border border-slate-800 rounded-xl px-3 py-1.5 text-xs text-slate-200 max-w-[220px]"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    Project: {p.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          {agentSubTab === 'agents' && (
            <AgentDirectoryConfigTab
              agents={agents}
              tools={tools}
              isAdmin={isAdmin}
              onAgentsChanged={() => void loadAgentSettingsData(projectId)}
            />
          )}

          {agentSubTab === 'tasks' && (
            <TaskManagerTab
              projectId={projectId}
              tasks={tasks}
              agents={agents}
              selectedTaskId={selectedTaskId}
              onSelectTask={setSelectedTaskId}
              onTasksChanged={() => void loadAgentSettingsData(projectId)}
            />
          )}

          {agentSubTab === 'files' && (
            <ResearchBrowserFilesTab projectId={projectId} initialSubTab="files" />
          )}

          {agentSubTab === 'workflows' && (
            <WorkflowBuilderTab
              projectId={projectId}
              agents={agents}
              workflows={workflows}
              executions={workflowExecs}
              onWorkflowsChanged={() => void loadAgentSettingsData(projectId)}
            />
          )}

          {agentSubTab === 'approvals' && (
            <ApprovalsSchedulerTab
              projectId={projectId}
              agents={agents}
              workflows={workflows}
              approvals={approvals}
              schedules={schedules}
              onRefresh={() => void loadAgentSettingsData(projectId)}
            />
          )}

          {agentSubTab === 'tools' && (
            <ToolAnalyticsAdminTab
              tools={tools}
              recentExecutions={toolExecutions}
              analytics={analytics}
              isAdmin={isAdmin}
              onRefresh={() => void loadAgentSettingsData(projectId)}
            />
          )}
        </div>
      )}

      {/* 5. Admin Panel, Team Management, Free Services, Provider Settings & Analytics */}
      {tab === 'admin' && (
        <AdminView
          section={adminSubSection}
          currentUser={user}
          onSelectSection={(sec) => {
            if (sec.startsWith('admin-')) {
              setAdminSubSection(sec as AdminSubSection);
            }
          }}
          onDataMutated={onDataMutated}
        />
      )}
    </div>
  );
};
