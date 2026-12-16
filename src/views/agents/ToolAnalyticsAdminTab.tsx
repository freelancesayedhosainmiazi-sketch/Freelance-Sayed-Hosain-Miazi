import React, { useState } from 'react';
import { Activity, BarChart3, ShieldCheck, Wrench } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import type {
  AgentWorkforceAnalytics,
  ToolExecutionRecord,
  ToolRegistryEntry,
} from '../../lib/agentTypes';

interface ToolAnalyticsAdminTabProps {
  tools: ToolRegistryEntry[];
  recentExecutions: ToolExecutionRecord[];
  analytics: AgentWorkforceAnalytics | null;
  isAdmin: boolean;
  onRefresh: () => void;
}

export const ToolAnalyticsAdminTab: React.FC<ToolAnalyticsAdminTabProps> = ({
  tools,
  recentExecutions,
  analytics,
  isAdmin,
  onRefresh,
}) => {
  const [msg, setMsg] = useState<string | null>(null);

  const toggleToolField = async (
    tool: ToolRegistryEntry,
    patch: Partial<{ enabled: boolean; requiresApproval: boolean }>
  ) => {
    setMsg(null);
    try {
      await apiRequest(`/api/agents/tools/${tool.id}`, {
        method: 'PATCH',
        body: patch,
      });
      onRefresh();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Failed to update tool setting.');
    }
  };

  return (
    <div className="space-y-5">
      {msg && (
        <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200">
          {msg}
        </div>
      )}

      {/* System Health & Feature Capability Matrix */}
      {analytics && (
        <div className="p-4 rounded-xl bg-[#0D1528] border border-slate-800/80 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-white">
                System Health, Cost Protection & Implementation Matrix
              </h3>
            </div>
            <div className="text-[11px] font-mono text-slate-400 tabular-nums">
              SQLite: {analytics.systemHealth.databaseConnected ? 'Connected' : 'Down'} · Worker:{' '}
              {analytics.systemHealth.workerRunning ? 'Running' : 'Stopped'} (ticks:{' '}
              {analytics.systemHealth.workerTickCount}) · FREE_ONLY:{' '}
              {analytics.systemHealth.freeOnlyEnforced ? 'Locked' : 'Admin Override'}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 pr-3 font-medium">Subsystem / Feature</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 font-medium">Verification Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {analytics.systemHealth.featureCapabilities.map((fc) => (
                  <tr key={fc.feature}>
                    <td className="py-2.5 pr-3 font-medium text-white">{fc.feature}</td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] whitespace-nowrap">
                      <span
                        className={
                          fc.status === 'IMPLEMENTED AND TESTED'
                            ? 'text-emerald-400'
                            : fc.status === 'IMPLEMENTED BUT NOT CONFIGURED'
                            ? 'text-amber-300'
                            : 'text-slate-400'
                        }
                      >
                        {fc.status}
                      </span>
                    </td>
                    <td className="py-2.5 text-slate-400">{fc.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tool Registry Table */}
      <div className="p-4 rounded-xl bg-[#0D1528] border border-slate-800/80 space-y-3">
        <div className="flex items-center gap-2">
          <Wrench className="w-4 h-4 text-blue-400" />
          <h3 className="text-sm font-semibold text-white">Tool Registry & Permission Controls</h3>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-2 pr-3 font-medium">Tool</th>
                <th className="py-2 pr-3 font-medium">Risk</th>
                <th className="py-2 pr-3 font-medium">Connection</th>
                <th className="py-2 pr-3 font-medium text-right">Rate/Min</th>
                <th className="py-2 pr-3 font-medium">Approval</th>
                <th className="py-2 font-medium">State</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {tools.map((t) => (
                <tr key={t.id}>
                  <td className="py-2.5 pr-3">
                    <div className="font-medium text-white">{t.name}</div>
                    <div className="text-[11px] text-slate-400">{t.description}</div>
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-300">{t.riskLevel}</td>
                  <td className="py-2.5 pr-3 font-mono text-[11px]">
                    <span
                      className={
                        t.configStatus === 'connected'
                          ? 'text-emerald-400'
                          : t.configStatus === 'blocked_free_only'
                          ? 'text-rose-300'
                          : 'text-amber-300'
                      }
                    >
                      {t.configStatus}
                    </span>
                  </td>
                  <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-slate-300">
                    {t.rateLimitPerMin}
                  </td>
                  <td className="py-2.5 pr-3">
                    <button
                      type="button"
                      disabled={!isAdmin}
                      onClick={() => toggleToolField(t, { requiresApproval: !t.requiresApproval })}
                      className="text-[11px] font-mono text-slate-200 underline disabled:no-underline disabled:opacity-60"
                    >
                      {t.requiresApproval ? 'Required' : 'Auto'}
                    </button>
                  </td>
                  <td className="py-2.5">
                    <button
                      type="button"
                      disabled={!isAdmin}
                      onClick={() => toggleToolField(t, { enabled: !t.enabled })}
                      className={`px-2.5 py-1 rounded text-[11px] font-medium ${
                        t.enabled
                          ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {t.enabled ? 'Enabled' : 'Disabled'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Agent Performance + Recent Audit & Tool Executions */}
      {analytics && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="p-4 rounded-xl bg-[#0D1528] border border-slate-800/80 space-y-3">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-indigo-400" />
              <h3 className="text-sm font-semibold text-white">Agent Metrics (Live DB)</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="py-1.5 pr-2 font-medium">Agent</th>
                    <th className="py-1.5 pr-2 text-right font-medium">Tasks</th>
                    <th className="py-1.5 pr-2 text-right font-medium">Done</th>
                    <th className="py-1.5 text-right font-medium">Tokens</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {analytics.byAgent.map((a) => (
                    <tr key={a.agentId}>
                      <td className="py-2 pr-2 text-white">{a.agentName}</td>
                      <td className="py-2 pr-2 text-right font-mono tabular-nums text-slate-300">
                        {a.totalTasks}
                      </td>
                      <td className="py-2 pr-2 text-right font-mono tabular-nums text-emerald-400">
                        {a.completedTasks}
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums text-slate-300">
                        {a.totalTokens.toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-[#0D1528] border border-slate-800/80 space-y-3">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-white">Recent Tool Executions & Audit Trail</h3>
            </div>
            <div className="space-y-1.5 max-h-64 overflow-y-auto text-[11px] font-mono">
              {recentExecutions.slice(0, 12).map((te) => (
                <div key={te.id} className="p-2 rounded bg-slate-900/75 border border-slate-800">
                  <div className="flex justify-between text-slate-200">
                    <span>
                      {te.agentId} · {te.toolId}
                    </span>
                    <span className="tabular-nums">
                      {te.status} · {te.durationMs}ms
                    </span>
                  </div>
                </div>
              ))}
              {analytics.recentAuditLogs.slice(0, 10).map((al) => (
                <div key={al.id} className="p-2 rounded bg-slate-900/40 border border-slate-800/70 text-slate-400">
                  {al.actorName} · {al.action} ({al.outcome})
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
