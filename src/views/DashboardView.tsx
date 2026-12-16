import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bot,
  CandlestickChart,
  CheckCircle2,
  CheckSquare,
  Code2,
  FolderKanban,
  Gauge,
  Image as ImageIcon,
  Lock,
  MessageSquare,
  Sparkles,
} from 'lucide-react';
import { apiRequest, formatCompactNumber, formatRelativeTime } from '../lib/api';
import type {
  AgentProfile,
  AgentWorkforceAnalytics,
  ProjectWorkspace,
} from '../lib/agentTypes';
import type {
  ActivityCategory,
  ActivityRecord,
  DashboardOverviewData,
  NavSection,
  SafeUser,
} from '../lib/types';
import { AgentSparkEmblem, GoogleGMark } from '../components/BrandMark';
import { DailySparklineArea, UsageDonutGauge } from '../components/UsageCharts';

interface DashboardViewProps {
  overview: DashboardOverviewData | null;
  loading: boolean;
  user: SafeUser | null;
  onNavigate: (section: NavSection, targetId?: string) => void;
}

const PROMO_ROCKET_IMG = '/src/assets/images/promo_rocket_card_1797358699904.jpg';

export const DashboardView: React.FC<DashboardViewProps> = ({
  overview,
  loading,
  user,
  onNavigate,
}) => {
  const [usageRange, setUsageRange] = useState<'month' | 'week'>('month');
  const [promoImgFailed, setPromoImgFailed] = useState(false);

  const [agentProjectsCount, setAgentProjectsCount] = useState<number>(0);
  const [activeAgentsCount, setActiveAgentsCount] = useState<number>(0);
  const [workforceStats, setWorkforceStats] = useState<AgentWorkforceAnalytics | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function loadPlatformStats() {
      try {
        const [projRes, agentsRes, analyticsRes] = await Promise.all([
          apiRequest<{ projects: ProjectWorkspace[] }>('/api/agents/projects'),
          apiRequest<{ agents: AgentProfile[] }>('/api/agents/agents'),
          apiRequest<{ analytics: AgentWorkforceAnalytics }>('/api/agents/analytics'),
        ]);
        if (cancelled) return;
        setAgentProjectsCount(projRes.projects.length);
        setActiveAgentsCount(agentsRes.agents.filter((a) => a.active).length);
        setWorkforceStats(analyticsRes.analytics);
      } catch {
        // Session may still be initializing
      }
    }
    void loadPlatformStats();
    return () => {
      cancelled = true;
    };
  }, []);

  const categoryMeta = (cat: ActivityCategory) => {
    switch (cat) {
      case 'agent':
        return {
          icon: Bot,
          bg: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/25',
          nav: 'agent-mode' as NavSection,
        };
      case 'coding':
        return {
          icon: Code2,
          bg: 'bg-indigo-500/20 text-indigo-300 border-indigo-400/25',
          nav: 'coding' as NavSection,
        };
      case 'image':
        return {
          icon: ImageIcon,
          bg: 'bg-amber-500/20 text-amber-300 border-amber-400/25',
          nav: 'image' as NavSection,
        };
      case 'quotex':
        return {
          icon: CandlestickChart,
          bg: 'bg-cyan-500/20 text-cyan-300 border-cyan-400/25',
          nav: 'quotex-lab' as NavSection,
        };
      case 'video':
        return {
          icon: Sparkles,
          bg: 'bg-purple-500/20 text-purple-300 border-purple-400/25',
          nav: 'video' as NavSection,
        };
      default:
        return {
          icon: MessageSquare,
          bg: 'bg-blue-500/20 text-blue-300 border-blue-400/25',
          nav: 'chat' as NavSection,
        };
    }
  };

  const statusStyle = (status: ActivityRecord['status']) => {
    if (status === 'Completed') return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
    if (status === 'Awaiting Approval') return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    if (status === 'Failed') return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
    return 'bg-blue-500/15 text-blue-300 border-blue-500/30';
  };

  const usage = overview?.usage;
  const provider = overview?.provider;
  const costProtection = overview?.costProtection;
  const weekTokens = (usage?.dailySeries || []).reduce((sum, d) => sum + d.tokens, 0);
  const displayedTokens = usageRange === 'week' ? weekTokens : usage?.totalTokens ?? 0;
  const tokenLimit = usage?.tokenLimit ?? 615_000;
  const displayedRemaining = Math.max(0, tokenLimit - displayedTokens);
  const displayedPercent =
    tokenLimit > 0 ? Math.min(100, Math.round((displayedTokens / tokenLimit) * 100)) : 0;

  const totalProjects = agentProjectsCount + (overview?.counts?.projects ?? 0);
  const totalTasks = workforceStats?.totalTasks ?? 0;
  const dailyReqUsed = costProtection?.dailyRequestsUsed ?? 0;
  const dailyReqLimit = costProtection?.dailyRequestLimit ?? 200;

  return (
    <div className="space-y-5 pb-6">
      {/* TOP ROW: Platform Overview Banner + Spotlight */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 sm:gap-5 items-stretch">
        {/* Left 8 columns: Welcome + Core Platform KPI Cards */}
        <div className="xl:col-span-8 flex flex-col justify-between gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-0.5">
            <div className="flex items-start gap-3.5">
              <AgentSparkEmblem className="w-11 h-11 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <h2 className="font-display text-xl sm:text-2xl font-bold text-white tracking-tight">
                  OSBD AI Platform Overview
                </h2>
                <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
                  Real-time workspace metrics, free quota status, and quick access to AI Studios.
                </p>
              </div>
            </div>

            <div className="shrink-0 sm:text-right pl-[56px] sm:pl-0">
              <div className="text-xs font-medium text-emerald-300">
                {provider?.configured
                  ? `Ready · ${overview?.aiUsageMode || 'FREE_ONLY'}`
                  : 'Gemini API Key Required'}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Signed in as {user?.name || 'OSBD Team'}
              </div>
            </div>
          </div>

          {/* 4 Core Platform Overview Metrics */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="osbd-panel rounded-2xl p-4 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Total Projects</span>
                <FolderKanban className="w-4 h-4 text-emerald-400" />
              </div>
              <div className="font-display text-2xl font-bold text-white tabular-nums">
                {totalProjects}
              </div>
              <div className="text-[11px] text-slate-500">
                {agentProjectsCount} agent · {overview?.counts?.projects ?? 0} coding
              </div>
            </div>

            <div className="osbd-panel rounded-2xl p-4 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Total Tasks</span>
                <CheckSquare className="w-4 h-4 text-emerald-400" />
              </div>
              <div className="font-display text-2xl font-bold text-white tabular-nums">
                {totalTasks}
              </div>
              <div className="text-[11px] text-slate-500 tabular-nums">
                {workforceStats?.completedTasks ?? 0} completed ·{' '}
                {workforceStats?.pendingApprovals ?? 0} pending
              </div>
            </div>

            <div className="osbd-panel rounded-2xl p-4 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Active Agents</span>
                <Bot className="w-4 h-4 text-emerald-400" />
              </div>
              <div className="font-display text-2xl font-bold text-white tabular-nums">
                {activeAgentsCount}
              </div>
              <div className="text-[11px] text-slate-500">
                Master + Specialists
              </div>
            </div>

            <div className="osbd-panel rounded-2xl p-4 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Free Quota Usage</span>
                <Gauge className="w-4 h-4 text-emerald-400" />
              </div>
              <div className="font-display text-2xl font-bold text-white tabular-nums">
                {dailyReqUsed}
                <span className="text-sm font-normal text-slate-400">/{dailyReqLimit}</span>
              </div>
              <div className="text-[11px] text-emerald-400 font-mono">
                $0.00 paid spend
              </div>
            </div>
          </div>

          {/* Quick Access to AI Studios */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <button
              type="button"
              onClick={() => onNavigate('agent-mode')}
              className="group text-left rounded-2xl p-4 bg-gradient-to-b from-emerald-950/70 via-[#0E1F23] to-[#0B1520] border border-emerald-500/35 hover:border-emerald-400/70 osbd-panel-hover flex items-center sm:flex-col sm:items-start gap-3"
            >
              <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center text-emerald-400 shrink-0">
                <Bot className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="font-display font-bold text-sm text-white">Agent Workspace</div>
                <p className="text-[11.5px] text-slate-300/85 mt-0.5 leading-snug">
                  Multi-agent task execution, workflows & files.
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('chat')}
              className="group text-left rounded-2xl p-4 bg-gradient-to-b from-[#132952] via-[#0F1F3E] to-[#0C1730] border border-blue-500/30 hover:border-blue-400/60 osbd-panel-hover flex items-center sm:flex-col sm:items-start gap-3"
            >
              <div className="w-10 h-10 rounded-xl bg-blue-500/20 border border-blue-400/30 flex items-center justify-center text-blue-400 shrink-0">
                <MessageSquare className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="font-display font-bold text-sm text-white">AI Chat</div>
                <p className="text-[11.5px] text-slate-300/85 mt-0.5 leading-snug">
                  Direct Gemini conversations & file Q&A.
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('coding')}
              className="group text-left rounded-2xl p-4 bg-gradient-to-b from-[#211E50] via-[#18163B] to-[#12112D] border border-indigo-400/30 hover:border-indigo-400/60 osbd-panel-hover flex items-center sm:flex-col sm:items-start gap-3"
            >
              <div className="w-10 h-10 rounded-xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center text-indigo-300 shrink-0">
                <Code2 className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="font-display font-bold text-sm text-white">Coding Studio</div>
                <p className="text-[11.5px] text-slate-300/85 mt-0.5 leading-snug">
                  Build & preview code projects with AI.
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('quotex-lab')}
              className="group text-left rounded-2xl p-4 bg-gradient-to-b from-[#10263B] via-[#0D1D30] to-[#0A1525] border border-cyan-500/30 hover:border-cyan-400/60 osbd-panel-hover flex items-center sm:flex-col sm:items-start gap-3"
            >
              <div className="w-10 h-10 rounded-xl bg-cyan-500/20 border border-cyan-400/30 flex items-center justify-center text-cyan-300 shrink-0">
                <CandlestickChart className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="font-display font-bold text-sm text-white">Quotex Research</div>
                <p className="text-[11.5px] text-slate-300/85 mt-0.5 leading-snug">
                  FX indicator analysis & backtesting lab.
                </p>
              </div>
            </button>
          </div>
        </div>

        {/* Right 4 columns: Platform Spotlight Card */}
        <div className="xl:col-span-4 relative rounded-2xl overflow-hidden border border-emerald-500/25 min-h-[210px] flex flex-col justify-center p-5 sm:p-6 bg-[#091227]">
          {!promoImgFailed ? (
            <img
              src={PROMO_ROCKET_IMG}
              alt="OSBD AI Agent launching engineering projects"
              referrerPolicy="no-referrer"
              onError={() => setPromoImgFailed(true)}
              className="absolute inset-0 w-full h-full object-cover object-right"
            />
          ) : (
            <div className="absolute inset-0 bg-gradient-to-br from-[#0E1E44] via-[#0B1530] to-[#0F2420]" />
          )}
          <div
            className="absolute inset-0 bg-gradient-to-r from-[#071024]/95 via-[#08132B]/85 to-[#08132B]/35"
            aria-hidden="true"
          />
          <div className="relative z-10 max-w-[85%] space-y-2.5">
            <h3 className="font-display text-xl sm:text-2xl font-bold text-white leading-[1.15] tracking-tight">
              Dream Big, Build Bigger
            </h3>
            <p className="text-[13px] text-slate-300">
              Delegate multi-step research, writing, data & code tasks cleanly inside Agent Workspace.
            </p>
            <div className="pt-1.5 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onNavigate('agent-mode')}
                className="inline-flex items-center gap-2 px-4 min-h-[40px] py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow-lg shadow-emerald-950/50 transition-colors whitespace-nowrap"
              >
                <span>Open Agent Workspace</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Cost Protection Alert Banner */}
      {(costProtection?.approachingLimit || costProtection?.quotaExhausted) && (
        <div className="p-3.5 rounded-2xl bg-amber-500/12 border border-amber-500/35 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-start sm:items-center gap-2.5 text-amber-200">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
            <span>{costProtection.warnings[0]}</span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('admin-free-services')}
            className="text-xs font-semibold text-amber-300 hover:text-white inline-flex items-center gap-1 shrink-0"
          >
            <span>Manage Limits</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* MIDDLE ROW: Recent Activities + API/Token Usage + System Health */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-12 gap-4 sm:gap-5 items-stretch">
        {/* Card 1: Recent Activities (5 cols on xl) */}
        <section className="md:col-span-2 xl:col-span-5 osbd-panel rounded-2xl p-4 sm:p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2 mb-3.5">
              <div className="min-w-0">
                <h3 className="font-display text-[15.5px] font-bold text-white">
                  Recent Activities
                </h3>
                {overview?.showingDemoActivity && (
                  <p className="text-[11.5px] text-slate-400 mt-0.5">
                    Sample activity until your first real run
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => onNavigate('history')}
                className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400 hover:text-emerald-300 whitespace-nowrap shrink-0 min-h-[36px] px-1"
              >
                <span>View All</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {loading && !overview ? (
              <div className="space-y-2.5">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-12 rounded-xl bg-slate-800/40 animate-pulse" />
                ))}
              </div>
            ) : (
              <div className="divide-y divide-slate-800/70">
                {(overview?.recentActivity || []).slice(0, 5).map((item) => {
                  const meta = categoryMeta(item.category);
                  const Icon = meta.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onNavigate(meta.nav, item.targetId)}
                      className="w-full min-h-[52px] py-2.5 first:pt-1 last:pb-1 flex items-center justify-between gap-2.5 text-left hover:bg-slate-800/30 px-2 -mx-2 rounded-xl transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${meta.bg}`}
                        >
                          <Icon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium text-slate-100 truncate">
                            {item.title}
                          </div>
                          <div className="text-[11px] text-slate-500 flex items-center gap-1.5 truncate">
                            <span className="truncate">{item.isDemo ? 'Demo Sample' : item.userName}</span>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums shrink-0">{formatRelativeTime(item.updatedAt)}</span>
                          </div>
                        </div>
                      </div>

                      <span
                        className={`text-[11px] font-medium px-2.5 py-1 rounded-lg border shrink-0 whitespace-nowrap ${statusStyle(
                          item.status
                        )}`}
                      >
                        {item.isDemo ? 'Sample' : item.status}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Card 2: API & Token Usage (4 cols on xl) */}
        <section className="md:col-span-1 xl:col-span-4 osbd-panel rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h3 className="font-display text-[15.5px] font-bold text-white">API & Token Usage</h3>
              <p className="text-[11.5px] text-slate-400 truncate">
                {usage?.hasData
                  ? `${usage.totalRequests} API calls · ${dailyReqUsed}/${dailyReqLimit} today`
                  : `${overview?.aiUsageMode || 'FREE_ONLY'} · $0.00 paid spend`}
              </p>
            </div>
            <select
              value={usageRange}
              onChange={(e) => setUsageRange(e.target.value as 'month' | 'week')}
              aria-label="Usage timeframe"
              className="text-xs bg-[#0B1222] border border-slate-700/80 text-slate-200 rounded-lg px-2.5 py-1.5 min-h-[36px] focus:outline-none focus:border-emerald-500 shrink-0"
            >
              <option value="month">This Month</option>
              <option value="week">Last 7 Days</option>
            </select>
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
            <UsageDonutGauge percent={displayedPercent} size={108} />
            <div className="flex-1 w-full space-y-2.5 text-[12.5px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400 flex items-center gap-2">
                  <span className="w-2 h-2 rounded-xs bg-emerald-500 shrink-0" />
                  Token Usage
                </span>
                <span className="font-mono font-semibold text-white tabular-nums">
                  {formatCompactNumber(displayedTokens)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400 flex items-center gap-2">
                  <span className="w-2 h-2 rounded-xs bg-cyan-400 shrink-0" />
                  Remaining
                </span>
                <span className="font-mono font-semibold text-white tabular-nums">
                  {formatCompactNumber(displayedRemaining)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400 flex items-center gap-2">
                  <span className="w-2 h-2 rounded-xs bg-slate-500 shrink-0" />
                  Token Limit
                </span>
                <span className="font-mono font-semibold text-slate-300 tabular-nums">
                  {formatCompactNumber(tokenLimit)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-800/80">
                <span className="text-slate-400">API Requests</span>
                <span className="font-mono text-slate-200 tabular-nums">
                  {usage?.totalRequests ?? 0}
                </span>
              </div>
            </div>
          </div>

          <DailySparklineArea series={usage?.dailySeries || []} height={62} />
        </section>

        {/* Card 3: System Health (3 cols on xl) */}
        <section className="md:col-span-1 xl:col-span-3 osbd-panel rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-start justify-between gap-2">
              <GoogleGMark className="w-10 h-10" />
              <span
                className={`text-[11.5px] font-semibold px-2.5 py-1 rounded-lg border whitespace-nowrap ${
                  provider?.configured
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                    : 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                }`}
              >
                {provider?.status || 'Checking'}
              </span>
            </div>

            <div className="mt-4">
              <h3 className="font-display text-[17px] font-bold text-white">System Health</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Free Tier Guard · Paid Blocked
              </p>
            </div>

            <ul className="mt-4 space-y-2.5 text-[12.5px] text-slate-200">
              <li className="flex items-center gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Gemini API ({provider?.status || 'Checking'})</span>
              </li>
              <li className="flex items-center gap-2.5">
                <Activity className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>
                  Background Worker:{' '}
                  {workforceStats?.systemHealth.workerRunning ? 'Running' : 'Standby'}
                </span>
              </li>
              <li className="flex items-center gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>
                  SQLite DB:{' '}
                  {workforceStats?.systemHealth.databaseConnected ? 'Connected' : 'Ready'}
                </span>
              </li>
              <li className="flex items-center gap-2.5">
                <Lock className="w-4 h-4 text-amber-400 shrink-0" />
                <span className="text-slate-400">Paid Image/Video Locked</span>
              </li>
            </ul>
          </div>

          <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => onNavigate('usage')}
              className="text-xs text-slate-400 hover:text-white"
            >
              Usage Details
            </button>
            <button
              type="button"
              onClick={() => onNavigate('admin-free-services')}
              className="text-xs font-medium text-emerald-400 hover:text-emerald-300 inline-flex items-center gap-1 shrink-0 min-h-[36px]"
            >
              <span>Free Services</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </section>
      </div>
    </div>
  );
};
