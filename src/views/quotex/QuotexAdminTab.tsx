import React, { useCallback, useEffect, useState } from 'react';
import { Pause, Play, RefreshCw, Shield, Wrench } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import type { SafeUser } from '../../lib/types';
import type {
  MarketDataSource,
  MonitoredPair,
  QuotexSystemLog,
  QuotexWorkerState,
} from '../../lib/quotexTypes';

interface QuotexAdminTabProps {
  user: SafeUser | null;
  pairs: MonitoredPair[];
  worker: QuotexWorkerState | null;
  onDataMutated: () => void;
}

export const QuotexAdminTab: React.FC<QuotexAdminTabProps> = ({
  user,
  pairs,
  worker,
  onDataMutated,
}) => {
  const isAdmin = user?.role === 'Super Admin' || user?.role === 'Admin';
  const [editablePairs, setEditablePairs] = useState<MonitoredPair[]>(pairs);
  const [sources, setSources] = useState<MarketDataSource[]>([]);
  const [logs, setLogs] = useState<QuotexSystemLog[]>([]);
  const [intervalSec, setIntervalSec] = useState(worker?.intervalSeconds ?? 120);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    setEditablePairs(pairs);
  }, [pairs]);

  const loadAdminData = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const res = await apiRequest<{
        logs: QuotexSystemLog[];
        sources: MarketDataSource[];
        worker: QuotexWorkerState;
      }>('/api/quotex/admin/logs');
      setLogs(res.logs);
      setSources(res.sources);
      setIntervalSec(res.worker.intervalSeconds);
    } catch {
      // ignore
    }
  }, [isAdmin]);

  useEffect(() => {
    void loadAdminData();
  }, [loadAdminData]);

  if (!isAdmin) {
    return (
      <div className="rounded-2xl bg-[#0D1528] border border-slate-800/80 p-8 text-center space-y-2">
        <Shield className="w-8 h-8 text-amber-400 mx-auto" />
        <h3 className="text-sm font-semibold text-white">Administrator Access Required</h3>
        <p className="text-xs text-slate-400">
          Only Super Admin and Admin roles can edit monitored currency pairs, test data sources, or control background workers.
        </p>
      </div>
    );
  }

  const handleWorkerAction = async (action: 'start' | 'pause' | 'sync_now' | 'set_interval') => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await apiRequest<{
        worker: QuotexWorkerState;
        cycle?: { summary: string };
      }>('/api/quotex/admin/worker', {
        method: 'POST',
        body: { action, intervalSeconds: intervalSec },
      });
      setStatusMsg(res.cycle?.summary || res.worker.lastCycleSummary);
      await loadAdminData();
      onDataMutated();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Worker command failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSavePairs = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      await apiRequest('/api/quotex/admin/pairs', {
        method: 'PATCH',
        body: {
          pairs: editablePairs.map((p) => ({
            slotOrder: p.slotOrder,
            symbol: p.symbol,
            timeframe: p.timeframe,
            enabled: p.enabled,
            sourceId: p.sourceId,
          })),
        },
      });
      setStatusMsg('Updated 5 monitored currency pairs configuration.');
      await loadAdminData();
      onDataMutated();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to save monitored pairs.');
    } finally {
      setBusy(false);
    }
  };

  const handleTestSource = async (id: string) => {
    setBusy(true);
    try {
      const res = await apiRequest<{ message: string; sources: MarketDataSource[] }>(
        `/api/quotex/admin/sources/${id}/test`,
        { method: 'POST' }
      );
      setSources(res.sources);
      setStatusMsg(res.message);
      await loadAdminData();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {statusMsg && (
        <div className="rounded-xl bg-blue-500/10 border border-blue-500/30 px-4 py-2.5 text-xs text-blue-200">
          {statusMsg}
        </div>
      )}

      {/* Background Worker Control */}
      <div className="rounded-2xl bg-[#0D1528] border border-slate-800/80 p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-white">Continuous Five-Pair Background Worker</h3>
            <p className="text-xs text-slate-400 font-mono">
              Cycles: {worker?.cycleCount ?? 0} · Last Summary: {worker?.lastCycleSummary || 'Idle'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <input
              type="number"
              min={30}
              max={3600}
              value={intervalSec}
              onChange={(e) => setIntervalSec(Number(e.target.value) || 90)}
              className="w-20 rounded-xl bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-white font-mono"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleWorkerAction('set_interval')}
              className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200"
            >
              Set Sec
            </button>
            {worker?.running ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleWorkerAction('pause')}
                className="px-3 py-1.5 rounded-xl bg-amber-600/25 border border-amber-500/40 text-amber-200 flex items-center gap-1"
              >
                <Pause className="w-3.5 h-3.5" /> Pause
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleWorkerAction('start')}
                className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white flex items-center gap-1"
              >
                <Play className="w-3.5 h-3.5" /> Start
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleWorkerAction('sync_now')}
              className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white flex items-center gap-1"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} /> Run Cycle Now
            </button>
          </div>
        </div>
      </div>

      {/* 5 Monitored Pairs Config */}
      <div className="rounded-2xl bg-[#0D1528] border border-slate-800/80 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Wrench className="w-4 h-4 text-indigo-400" />
            <h3 className="text-sm font-semibold text-white">Five Simultaneous Pair Slots</h3>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSavePairs()}
            className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
          >
            Save Pair Slots
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-5 gap-2.5 text-xs">
          {editablePairs.map((p, idx) => (
            <div key={p.id} className="rounded-xl bg-[#091020] border border-slate-800 p-3 space-y-2">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>Slot #{p.slotOrder}</span>
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={p.enabled}
                    onChange={(e) =>
                      setEditablePairs((prev) =>
                        prev.map((row, rIdx) => (rIdx === idx ? { ...row, enabled: e.target.checked } : row))
                      )
                    }
                  />
                  <span>Active</span>
                </label>
              </div>
              <input
                type="text"
                value={p.symbol}
                onChange={(e) =>
                  setEditablePairs((prev) =>
                    prev.map((row, rIdx) =>
                      rIdx === idx ? { ...row, symbol: e.target.value.toUpperCase() } : row
                    )
                  )
                }
                className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-white font-mono"
              />
              <select
                value={p.sourceId}
                onChange={(e) =>
                  setEditablePairs((prev) =>
                    prev.map((row, rIdx) => (rIdx === idx ? { ...row, sourceId: e.target.value } : row))
                  )
                }
                className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2 py-1.5 text-slate-200"
              >
                {sources
                  .filter((s) => s.billingTier === 'free')
                  .map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
              </select>
            </div>
          ))}
        </div>
      </div>

      {/* Market Data Providers Health + Worker Logs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-2xl bg-[#0D1528] border border-slate-800/80 p-4 space-y-3 text-xs">
          <h3 className="text-sm font-semibold text-white">Market Data Sources (FREE_ONLY Guarded)</h3>
          <div className="space-y-2">
            {sources.map((src) => (
              <div key={src.id} className="rounded-xl bg-[#091020] border border-slate-800 p-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white">{src.name}</span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleTestSource(src.id)}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-200"
                  >
                    Test Feed
                  </button>
                </div>
                <div className="font-mono text-[11px] text-slate-400">
                  Status: {src.status} · Used Today: {src.usedToday}/{src.dailyLimit} · 1m: {src.supportsOneMinute ? 'Yes' : 'No'}
                </div>
                {src.lastMessage && <div className="text-slate-400">{src.lastMessage}</div>}
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl bg-[#0D1528] border border-slate-800/80 p-4 space-y-3 text-xs">
          <h3 className="text-sm font-semibold text-white">Worker & System Event Logs</h3>
          <div className="space-y-1.5 max-h-[300px] overflow-y-auto font-mono text-[11px]">
            {logs.map((log) => (
              <div key={log.id} className="rounded-lg bg-[#091020] border border-slate-800/70 px-2.5 py-1.5">
                <div className="flex items-center justify-between text-slate-500">
                  <span className={log.level === 'error' ? 'text-rose-400' : log.level === 'warn' ? 'text-amber-300' : 'text-blue-300'}>
                    [{log.level.toUpperCase()}] {log.component}
                  </span>
                  <span>{log.createdAt.replace('T', ' ').slice(0, 19)}</span>
                </div>
                <div className="text-slate-200 font-sans mt-0.5">{log.message}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
