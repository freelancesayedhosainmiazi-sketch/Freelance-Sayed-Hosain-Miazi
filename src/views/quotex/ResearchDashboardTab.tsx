import React from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart2,
  Database,
  FlaskConical,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import type { QuotexDashboardOverview } from '../../lib/quotexTypes';

interface ResearchDashboardTabProps {
  overview: QuotexDashboardOverview | null;
  loading: boolean;
  onRefresh: () => void;
  onInspectPair: (symbol: string) => void;
  onSwitchTab: (tab: 'monitor' | 'data' | 'vision' | 'backtest' | 'simulation' | 'journal') => void;
}

export const ResearchDashboardTab: React.FC<ResearchDashboardTabProps> = ({
  overview,
  loading,
  onRefresh,
  onInspectPair,
  onSwitchTab,
}) => {
  if (loading && !overview) {
    return (
      <div className="rounded-2xl bg-[#0D1528] border border-slate-800/80 p-8 text-center text-sm text-slate-400">
        Loading database metrics from Quotex Research Lab…
      </div>
    );
  }

  const m = overview?.metrics;
  const worker = overview?.worker;

  const kpis = [
    { label: 'Research Sessions', value: m?.totalResearchSessions ?? 0, icon: Activity, color: 'text-blue-400' },
    { label: 'Monitored Pairs', value: m?.monitoredPairsCount ?? 0, icon: TrendingUp, color: 'text-indigo-400' },
    { label: 'Available Datasets', value: m?.availableDatasetsCount ?? 0, icon: Database, color: 'text-cyan-400' },
    { label: 'Pattern Analyses', value: m?.historicalAnalysesCount ?? 0, icon: BarChart2, color: 'text-purple-400' },
    { label: 'Backtest Runs', value: m?.backtestingExperimentsCount ?? 0, icon: FlaskConical, color: 'text-emerald-400' },
    {
      label: 'Demo Sim Net P&L',
      value: `${(m?.simulationNetPnl ?? 0) >= 0 ? '+' : ''}$${(m?.simulationNetPnl ?? 0).toFixed(2)}`,
      sub: `${m?.simulationTotalRuns ?? 0} virtual runs`,
      icon: ShieldAlert,
      color: (m?.simulationNetPnl ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400',
    },
  ];

  return (
    <div className="space-y-5">
      {/* Header status bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl bg-[#0D1528] border border-slate-800/80 p-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-sm font-semibold text-white">Research Terminal Status</span>
            <span
              className={`px-2 py-0.5 rounded-md text-[11px] font-medium border ${
                worker?.running
                  ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                  : 'bg-slate-800 text-slate-300 border-slate-700'
              }`}
            >
              {worker?.running ? `Background Worker Active (${worker.intervalSeconds}s)` : 'Worker Paused'}
            </span>
          </div>
          <p className="text-xs text-slate-400 font-mono tabular-nums">
            Last DB Update: {m?.lastSuccessfulDataUpdate ? m.lastSuccessfulDataUpdate.replace('T', ' ').slice(0, 19) + ' UTC' : 'No completed sync yet'} • Stored Candles: {m?.totalCandlesStored ?? 0}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onSwitchTab('data')}
            className="min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-xs font-medium text-slate-200 border border-slate-700/80 transition-colors"
          >
            Import CSV / Fetch Feed
          </button>
          <button
            type="button"
            onClick={onRefresh}
            className="min-h-[38px] px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white flex items-center gap-1.5 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh DB</span>
          </button>
        </div>
      </div>

      {/* Real Database Metrics Grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        {kpis.map((k) => {
          const Icon = k.icon;
          return (
            <div
              key={k.label}
              className="rounded-2xl bg-[#0D1528] border border-slate-800/80 p-4 flex flex-col justify-between gap-2"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11.5px] text-slate-400 font-medium">{k.label}</span>
                <Icon className={`w-4 h-4 ${k.color}`} />
              </div>
              <div>
                <div className="text-xl font-bold text-white font-mono tabular-nums">{k.value}</div>
                {k.sub && <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">{k.sub}</div>}
              </div>
            </div>
          );
        })}
      </div>

      {/* 5-Pair Live Overview Strip */}
      <div className="rounded-2xl bg-[#0D1528] border border-slate-800/80 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-white">Continuous Five-Pair Monitor</h2>
            <p className="text-xs text-slate-400">
              Independent background streams & latest verified reference quotes stored in SQLite
            </p>
          </div>
          <button
            type="button"
            onClick={() => onSwitchTab('monitor')}
            className="text-xs font-medium text-blue-400 hover:text-blue-300"
          >
            Open Multi-Pair Charts →
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {(overview?.pairs || []).map((pair) => (
            <button
              key={pair.id}
              type="button"
              onClick={() => onInspectPair(pair.symbol)}
              className="text-left rounded-xl bg-[#091020] hover:bg-[#0F1930] border border-slate-800 hover:border-blue-500/40 p-3.5 transition-all space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-bold text-sm text-white">{pair.symbol}</span>
                <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                  {pair.timeframe}
                </span>
              </div>

              <div className="text-lg font-bold font-mono tabular-nums text-white">
                {pair.lastPrice !== null
                  ? pair.lastPrice.toFixed(pair.symbol.includes('JPY') ? 3 : 5)
                  : '—'}
              </div>

              <div className="flex items-center justify-between text-[11px]">
                <span
                  className={
                    pair.connectionStatus === 'Connected'
                      ? 'text-emerald-400'
                      : pair.connectionStatus === 'Idle'
                        ? 'text-slate-400'
                        : 'text-amber-400'
                  }
                >
                  ● {pair.connectionStatus}
                </span>
                <span className="text-slate-500 tabular-nums">{pair.candleCount} bars</span>
              </div>

              <div className="text-[10.5px] text-slate-500 font-mono truncate">
                {pair.lastCandleTs ? pair.lastCandleTs.replace('T', ' ').slice(0, 16) + 'Z' : 'Awaiting candles'}
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Bottom 2 Columns: Data Quality Warnings & Recent Research Sessions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-2xl bg-[#0D1528] border border-slate-800/80 p-4 space-y-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400" />
            <h3 className="text-sm font-semibold text-white">Data Quality & Sync Warnings</h3>
          </div>
          {overview && overview.dataQualityWarnings.length > 0 ? (
            <ul className="space-y-2">
              {overview.dataQualityWarnings.map((w, i) => (
                <li
                  key={i}
                  className="text-xs text-amber-200/90 bg-amber-500/10 border border-amber-500/20 rounded-xl px-3 py-2 leading-relaxed"
                >
                  {w}
                </li>
              ))}
            </ul>
          ) : (
            <div className="text-xs text-slate-400 py-4 text-center border border-dashed border-slate-800 rounded-xl">
              No active connection failures or missing-candle alerts recorded.
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-[#0D1528] border border-slate-800/80 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">Recent AI & Quantitative Sessions</h3>
            <span className="text-[11px] text-slate-500 font-mono">
              {overview?.recentSessions.length ?? 0} recent
            </span>
          </div>
          {overview && overview.recentSessions.length > 0 ? (
            <div className="space-y-2 max-h-[260px] overflow-y-auto pr-1">
              {overview.recentSessions.map((ses) => (
                <div
                  key={ses.id}
                  className="rounded-xl bg-[#091020] border border-slate-800/80 p-3 space-y-1"
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-mono font-semibold text-blue-300">
                      {ses.symbol} · {ses.timeframe}
                    </span>
                    <span className="text-slate-500 font-mono">
                      {ses.createdAt.replace('T', ' ').slice(0, 16)}
                    </span>
                  </div>
                  <div className="text-xs text-slate-200 line-clamp-2">{ses.question}</div>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-xs text-slate-400 py-8 text-center border border-dashed border-slate-800 rounded-xl">
              No research sessions recorded yet. Open a monitored pair to calculate indicators or query the AI Research Assistant.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
