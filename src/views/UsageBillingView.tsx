import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Coins,
  Cpu,
  Lock,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { apiRequest, formatCompactNumber, formatRelativeTime } from '../lib/api';
import type { DashboardOverviewData, UsageRecord } from '../lib/types';
import { DailySparklineArea, UsageDonutGauge } from '../components/UsageCharts';

interface UsageBillingViewProps {
  overview: DashboardOverviewData | null;
}

export const UsageBillingView: React.FC<UsageBillingViewProps> = ({ overview }) => {
  const [records, setRecords] = useState<UsageRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiRequest<{ records: UsageRecord[] }>('/api/usage')
      .then((res) => setRecords(res.records))
      .finally(() => setLoading(false));
  }, [overview?.usage.totalRequests]);

  const usage = overview?.usage;
  const protection = overview?.costProtection;
  const aiUsageMode = overview?.aiUsageMode || 'FREE_ONLY';

  return (
    <div className="space-y-5">
      {/* Global Cost Protection Banner */}
      <div className="osbd-panel rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-emerald-500/25">
        <div className="flex items-start sm:items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <div className="text-sm font-bold text-white">
              Cost Protection Active: {aiUsageMode}
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Paid providers, paid models ({protection?.blockedPaidModelsCount ?? 5} blocked), and automatic upgrades are strictly disabled. Provider billing remains $0.00.
            </p>
          </div>
        </div>
        <span className="text-xs font-mono text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 px-3 py-1.5 rounded-lg shrink-0 self-start sm:self-center">
          $0.00 Spend Cap
        </span>
      </div>

      {/* Approaching / Exhausted Limit Warning */}
      {protection && (protection.approachingLimit || protection.quotaExhausted) && (
        <div className="p-4 rounded-2xl bg-amber-500/12 border border-amber-500/35 flex items-start gap-3 text-xs text-amber-200">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            {protection.warnings.map((w, idx) => (
              <div key={idx}>{w}</div>
            ))}
          </div>
        </div>
      )}

      {/* Top 4 Real KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="osbd-panel rounded-2xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Daily Free Request Cap</span>
            <Activity className="w-4 h-4 text-blue-400" />
          </div>
          <div className="font-display text-2xl font-bold text-white tabular-nums">
            {protection?.dailyRequestsUsed ?? 0} / {protection?.dailyRequestLimit ?? 200}
          </div>
          <div className="text-[11.5px] text-slate-500">
            Local cost-guard cap ({protection?.dailyPercentUsed ?? 0}% used today)
          </div>
        </div>

        <div className="osbd-panel rounded-2xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Monthly Token Volume</span>
            <Cpu className="w-4 h-4 text-cyan-400" />
          </div>
          <div className="font-display text-2xl font-bold text-white tabular-nums">
            {formatCompactNumber(usage?.totalTokens ?? 0)}
          </div>
          <div className="text-[11.5px] text-slate-500 tabular-nums">
            of {formatCompactNumber(usage?.tokenLimit ?? 615_000)} monthly soft limit
          </div>
        </div>

        <div className="osbd-panel rounded-2xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Blocked Paid Models</span>
            <Lock className="w-4 h-4 text-amber-400" />
          </div>
          <div className="font-display text-2xl font-bold text-white tabular-nums">
            {protection?.blockedPaidModelsCount ?? 5}
          </div>
          <div className="text-[11.5px] text-slate-500">
            Paid text, image & video calls rejected
          </div>
        </div>

        <div className="osbd-panel rounded-2xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Estimated Paid Spend</span>
            <Wallet className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="font-display text-2xl font-bold text-emerald-300 tabular-nums">
            ${(usage?.estimatedCostUsd ?? 0).toFixed(4)}
          </div>
          <div className="text-[11.5px] text-slate-500 tabular-nums">
            Locked at $0.00 budget in FREE_ONLY mode
          </div>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-5 osbd-panel rounded-2xl p-5 flex flex-col sm:flex-row items-center gap-6">
          <UsageDonutGauge percent={usage?.percentUsed ?? 0} size={136} />
          <div className="space-y-2.5 flex-1 w-full text-xs">
            <h3 className="font-display text-sm font-bold text-white">Free-Tier Usage Guard</h3>
            <div className="flex justify-between py-1 border-b border-slate-800">
              <span className="text-slate-400">Used Tokens (Month)</span>
              <span className="font-mono text-white tabular-nums">
                {(usage?.totalTokens ?? 0).toLocaleString()}
              </span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-800">
              <span className="text-slate-400">Total Requests (Month)</span>
              <span className="font-mono text-emerald-300 tabular-nums">
                {(usage?.totalRequests ?? 0).toLocaleString()}
              </span>
            </div>
            <div className="flex justify-between gap-2 py-1">
              <span className="text-slate-400">Provider Quota Note</span>
              <span className="font-mono text-slate-300 text-right">
                Local cap tracked
              </span>
            </div>
          </div>
        </section>

        <section className="lg:col-span-7 osbd-panel rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-bold text-white">7-Day Usage Trend</h3>
              <p className="text-xs text-slate-400">
                Recorded free-tier token volume per day across all studios
              </p>
            </div>
            <Coins className="w-4 h-4 text-blue-400 shrink-0" />
          </div>
          <DailySparklineArea series={usage?.dailySeries || []} height={110} />
        </section>
      </div>

      {/* Request Ledger */}
      <section className="osbd-panel rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <h3 className="font-display text-sm font-bold text-white">API Request Ledger</h3>
          <span className="text-xs font-mono text-slate-400 tabular-nums">{records.length} records</span>
        </div>

        {loading ? (
          <div className="p-5 space-y-2">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-10 rounded-lg bg-slate-800/40 animate-pulse" />
            ))}
          </div>
        ) : records.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <div className="text-sm font-semibold text-slate-200">No live API usage recorded yet</div>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              All usage numbers come strictly from backend Gemini free-tier calls. Send a message in AI Chat, analyze visuals in Image Studio, or invoke Coding Studio to see live telemetry here.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-900/70 text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="px-5 py-3 font-medium">Time</th>
                  <th className="px-4 py-3 font-medium">Member</th>
                  <th className="px-4 py-3 font-medium">Studio</th>
                  <th className="px-4 py-3 font-medium">Model</th>
                  <th className="px-4 py-3 font-medium text-right">Tokens</th>
                  <th className="px-4 py-3 font-medium text-right">Latency</th>
                  <th className="px-5 py-3 font-medium text-right">Est. Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {records.map((rec) => (
                  <tr key={rec.id} className="hover:bg-slate-800/25">
                    <td className="px-5 py-3 text-slate-400 tabular-nums whitespace-nowrap">
                      {formatRelativeTime(rec.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-slate-200">{rec.userName}</td>
                    <td className="px-4 py-3 capitalize text-slate-300">{rec.category}</td>
                    <td className="px-4 py-3 font-mono text-blue-300">{rec.model}</td>
                    <td className="px-4 py-3 text-right font-mono text-white tabular-nums">
                      {rec.totalTokens.toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-400 tabular-nums">
                      {(rec.latencyMs / 1000).toFixed(2)}s
                    </td>
                    <td className="px-5 py-3 text-right font-mono text-emerald-300 tabular-nums">
                      ${rec.estimatedCostUsd.toFixed(4)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
