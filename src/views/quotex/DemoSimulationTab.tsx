import React, { useCallback, useEffect, useState } from 'react';
import { RotateCcw, ShieldAlert } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import type { DatasetRecord, SimulationAccount, SimulationRecord } from '../../lib/quotexTypes';

interface DemoSimulationTabProps {
  onDataMutated: () => void;
}

export const DemoSimulationTab: React.FC<DemoSimulationTabProps> = ({ onDataMutated }) => {
  const [account, setAccount] = useState<SimulationAccount | null>(null);
  const [records, setRecords] = useState<SimulationRecord[]>([]);
  const [datasets, setDatasets] = useState<DatasetRecord[]>([]);

  const [symbol, setSymbol] = useState('EUR/USD');
  const [timeframe, setTimeframe] = useState('1m');
  const [datasetId, setDatasetId] = useState('');
  const [direction, setDirection] = useState<'UP' | 'DOWN'>('UP');
  const [virtualStake, setVirtualStake] = useState(100);
  const [payoutRate, setPayoutRate] = useState(0.8);
  const [horizonCandles, setHorizonCandles] = useState(1);
  const [notes, setNotes] = useState('');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [simRes, dsRes] = await Promise.all([
        apiRequest<{ account: SimulationAccount; records: SimulationRecord[] }>('/api/quotex/simulation'),
        apiRequest<{ datasets: DatasetRecord[] }>('/api/quotex/datasets'),
      ]);
      setAccount(simRes.account);
      setRecords(simRes.records);
      setDatasets(dsRes.datasets);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRunSimulation = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunning(true);
    setError(null);
    try {
      const res = await apiRequest<{ account: SimulationAccount; record: SimulationRecord }>(
        '/api/quotex/simulation/run',
        {
          method: 'POST',
          body: {
            symbol,
            timeframe,
            datasetId: datasetId || undefined,
            hypothesisDirection: direction,
            virtualStake,
            payoutRate,
            horizonCandles,
            notes,
          },
        }
      );
      setAccount(res.account);
      setRecords((prev) => [res.record, ...prev]);
      setNotes('');
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Simulation failed.');
    } finally {
      setRunning(false);
    }
  };

  const handleReset = async () => {
    setError(null);
    const res = await apiRequest<{ account: SimulationAccount }>('/api/quotex/simulation/reset', {
      method: 'POST',
      body: { startingBalance: 10000 },
    });
    setAccount(res.account);
    setRecords([]);
    onDataMutated();
  };

  const winRate =
    account && account.totalRuns > 0 ? ((account.wins / account.totalRuns) * 100).toFixed(1) : '0.0';

  return (
    <div className="space-y-4">
      {/* Mandatory DEMO ONLY Banner */}
      <div className="rounded-2xl bg-amber-500/15 border border-amber-400/40 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 text-amber-200 text-xs font-semibold">
          <ShieldAlert className="w-5 h-5 text-amber-300 shrink-0" />
          <span>
            DEMO ONLY — SIMULATED — NOT REAL MONEY. Replays historical stored candles solely to illustrate payoff math, risk-of-ruin, and variance. Zero live broker access.
          </span>
        </div>
        <button
          type="button"
          onClick={() => void handleReset()}
          className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 flex items-center gap-1.5 shrink-0"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Reset Demo ($10,000)</span>
        </button>
      </div>

      {/* Virtual Account Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono tabular-nums">
        <div className="rounded-2xl bg-[#0D1528] border border-slate-800/80 p-4">
          <div className="text-[11px] font-sans text-slate-400">Virtual Balance (DEMO)</div>
          <div className="text-xl font-bold text-white mt-1">
            ${(account?.currentBalance ?? 10000).toFixed(2)}
          </div>
        </div>
        <div className="rounded-2xl bg-[#0D1528] border border-slate-800/80 p-4">
          <div className="text-[11px] font-sans text-slate-400">Simulated Net P&amp;L</div>
          <div
            className={`text-xl font-bold mt-1 ${
              (account?.netPnl ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {(account?.netPnl ?? 0) >= 0 ? '+' : ''}${(account?.netPnl ?? 0).toFixed(2)}
          </div>
        </div>
        <div className="rounded-2xl bg-[#0D1528] border border-slate-800/80 p-4">
          <div className="text-[11px] font-sans text-slate-400">Runs (W / L / T)</div>
          <div className="text-lg font-bold text-slate-200 mt-1">
            {account?.totalRuns ?? 0}{' '}
            <span className="text-xs text-slate-400">
              ({account?.wins ?? 0}/{account?.losses ?? 0}/{account?.ties ?? 0})
            </span>
          </div>
        </div>
        <div className="rounded-2xl bg-[#0D1528] border border-slate-800/80 p-4">
          <div className="text-[11px] font-sans text-slate-400">Simulated Win Rate</div>
          <div className="text-xl font-bold text-blue-300 mt-1">{winRate}%</div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Replay Simulation Form */}
        <form
          onSubmit={handleRunSimulation}
          className="lg:col-span-4 rounded-2xl bg-[#0D1528] border border-slate-800/80 p-4 space-y-3 text-xs"
        >
          <h3 className="text-sm font-semibold text-white">Historical Replay Simulator (Demo)</h3>
          {error && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-2.5 text-rose-200">
              {error}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <select
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-white"
            >
              {['EUR/USD', 'GBP/USD', 'USD/JPY', 'AUD/USD', 'USD/CAD'].map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
            <select
              value={timeframe}
              onChange={(e) => setTimeframe(e.target.value)}
              className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-white"
            >
              <option value="1m">1m</option>
              <option value="5m">5m</option>
              <option value="15m">15m</option>
              <option value="1h">1h</option>
              <option value="1d">1d</option>
            </select>
          </div>

          <select
            value={datasetId}
            onChange={(e) => setDatasetId(e.target.value)}
            className="w-full rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-white"
          >
            <option value="">Any Stored Candles ({symbol} {timeframe})</option>
            {datasets
              .filter((d) => d.symbol === symbol)
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.candleCount} bars)
                </option>
              ))}
          </select>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setDirection('UP')}
              className={`py-2 rounded-xl font-semibold border ${
                direction === 'UP'
                  ? 'bg-emerald-600/25 border-emerald-500 text-emerald-200'
                  : 'bg-slate-900 border-slate-800 text-slate-400'
              }`}
            >
              Hypothesis: UP
            </button>
            <button
              type="button"
              onClick={() => setDirection('DOWN')}
              className={`py-2 rounded-xl font-semibold border ${
                direction === 'DOWN'
                  ? 'bg-rose-600/25 border-rose-500 text-rose-200'
                  : 'bg-slate-900 border-slate-800 text-slate-400'
              }`}
            >
              Hypothesis: DOWN
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400 block">Virtual Stake ($)</span>
              <input
                type="number"
                min={1}
                max={5000}
                value={virtualStake}
                onChange={(e) => setVirtualStake(Number(e.target.value) || 100)}
                className="w-full rounded-xl bg-slate-900 border border-slate-700 px-2.5 py-2 text-white font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400 block">Payout Ratio</span>
              <input
                type="number"
                step={0.05}
                min={0.5}
                max={0.95}
                value={payoutRate}
                onChange={(e) => setPayoutRate(Number(e.target.value) || 0.8)}
                className="w-full rounded-xl bg-slate-900 border border-slate-700 px-2.5 py-2 text-white font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400 block">Bars Ahead</span>
              <input
                type="number"
                min={1}
                max={10}
                value={horizonCandles}
                onChange={(e) => setHorizonCandles(Number(e.target.value) || 1)}
                className="w-full rounded-xl bg-slate-900 border border-slate-700 px-2.5 py-2 text-white font-mono"
              />
            </label>
          </div>

          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Hypothesis note (optional)"
            className="w-full rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-white"
          />

          <button
            type="submit"
            disabled={running}
            className="w-full min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 font-semibold text-white"
          >
            {running ? 'Simulating…' : 'Run Historical Demo Step'}
          </button>
        </form>

        {/* Ledger */}
        <div className="lg:col-span-8 rounded-2xl bg-[#0D1528] border border-slate-800/80 p-4 space-y-3">
          <h3 className="text-sm font-semibold text-white">Simulated Demo Ledger (Educational Only)</h3>
          <div className="overflow-x-auto max-h-[360px]">
            <table className="w-full text-left text-xs border-collapse font-mono tabular-nums">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400 font-sans">
                  <th className="py-2 pr-3">Pair</th>
                  <th className="py-2 pr-3">Hypothesis</th>
                  <th className="py-2 pr-3">Entry → Exit</th>
                  <th className="py-2 pr-3">Stake</th>
                  <th className="py-2 pr-3">Outcome</th>
                  <th className="py-2 pr-3">Virtual P&amp;L</th>
                  <th className="py-2">Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {records.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500 font-sans">
                      No simulation runs yet. Import candles or sync a pair to replay demo scenarios.
                    </td>
                  </tr>
                ) : (
                  records.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2 pr-3 text-white">{r.symbol} · {r.timeframe}</td>
                      <td className="py-2 pr-3">{r.hypothesisDirection}</td>
                      <td className="py-2 pr-3 text-slate-300">{r.entryPrice} → {r.exitPrice}</td>
                      <td className="py-2 pr-3">${r.virtualStake}</td>
                      <td className="py-2 pr-3">
                        <span
                          className={
                            r.outcome === 'WIN'
                              ? 'text-emerald-400 font-semibold'
                              : r.outcome === 'LOSS'
                                ? 'text-rose-400 font-semibold'
                                : 'text-slate-400'
                          }
                        >
                          {r.outcome}
                        </span>
                      </td>
                      <td className={`py-2 pr-3 ${r.pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {r.pnl >= 0 ? '+' : ''}${r.pnl.toFixed(2)}
                      </td>
                      <td className="py-2 text-white">${r.balanceAfter.toFixed(2)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
