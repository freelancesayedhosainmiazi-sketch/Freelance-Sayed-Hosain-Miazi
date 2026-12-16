import React, { useCallback, useEffect, useState } from 'react';
import { FlaskConical, Play } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import type { BacktestExperiment, BacktestRuleType, DatasetRecord } from '../../lib/quotexTypes';

interface BacktestingLabTabProps {
  onDataMutated: () => void;
}

const RULE_LABELS: Record<BacktestRuleType, string> = {
  rsi_oversold_rebound: 'RSI Mean-Reversion Thresholds (Oversold/Overbought)',
  rsi_overbought_pullback: 'RSI Overbought Pullback Study',
  ema_crossover_bullish: 'EMA Fast / Slow Crossover Momentum',
  bollinger_lower_reversion: 'Bollinger Band Extremes Mean Reversion',
  bullish_engulfing_trend: 'Engulfing Candlestick Pattern Event Study',
};

export const BacktestingLabTab: React.FC<BacktestingLabTabProps> = ({ onDataMutated }) => {
  const [backtests, setBacktests] = useState<BacktestExperiment[]>([]);
  const [datasets, setDatasets] = useState<DatasetRecord[]>([]);
  const [active, setActive] = useState<BacktestExperiment | null>(null);

  const [symbol, setSymbol] = useState('EUR/USD');
  const [timeframe, setTimeframe] = useState('1m');
  const [datasetId, setDatasetId] = useState('');
  const [ruleType, setRuleType] = useState<BacktestRuleType>('rsi_oversold_rebound');
  const [horizonCandles, setHorizonCandles] = useState(1);
  const [trainRatio, setTrainRatio] = useState(0.7);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [btRes, dsRes] = await Promise.all([
        apiRequest<{ backtests: BacktestExperiment[] }>('/api/quotex/backtests'),
        apiRequest<{ datasets: DatasetRecord[] }>('/api/quotex/datasets'),
      ]);
      setBacktests(btRes.backtests);
      setDatasets(dsRes.datasets);
      if (!active && btRes.backtests.length > 0) setActive(btRes.backtests[0]);
    } catch {
      // ignore
    }
  }, [active]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRun = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunning(true);
    setError(null);
    try {
      const res = await apiRequest<{ experiment: BacktestExperiment }>('/api/quotex/backtests', {
        method: 'POST',
        body: {
          symbol,
          timeframe,
          datasetId: datasetId || undefined,
          ruleType,
          horizonCandles,
          trainRatio,
        },
      });
      setActive(res.experiment);
      await load();
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backtest execution failed.');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Configuration Sidebar */}
      <form
        onSubmit={handleRun}
        className="lg:col-span-4 rounded-2xl bg-[#0D1528] border border-slate-800/80 p-4 space-y-3"
      >
        <div className="flex items-center gap-2">
          <FlaskConical className="w-4 h-4 text-emerald-400" />
          <h3 className="text-sm font-semibold text-white">Historical Backtesting Laboratory</h3>
        </div>
        <p className="text-xs text-slate-400 leading-relaxed">
          Evaluates indicator rules strictly out-of-sample using chronological train/test separation (zero look-ahead bias). Requires ≥30 stored candles.
        </p>

        {error && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-2.5 text-xs text-rose-200">
            {error}
          </div>
        )}

        <div className="space-y-2.5 text-xs">
          <label className="block space-y-1">
            <span className="text-slate-400">Currency Pair</span>
            <select
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              className="w-full rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-white"
            >
              {['EUR/USD', 'GBP/USD', 'USD/JPY', 'AUD/USD', 'USD/CAD'].map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-slate-400">Timeframe</span>
            <select
              value={timeframe}
              onChange={(e) => setTimeframe(e.target.value)}
              className="w-full rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-white"
            >
              <option value="1m">1m</option>
              <option value="5m">5m</option>
              <option value="15m">15m</option>
              <option value="1h">1h</option>
              <option value="1d">1d</option>
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-slate-400">Dataset Scope</span>
            <select
              value={datasetId}
              onChange={(e) => setDatasetId(e.target.value)}
              className="w-full rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-white"
            >
              <option value="">All Stored Candles ({symbol} {timeframe})</option>
              {datasets
                .filter((d) => d.symbol === symbol)
                .map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.candleCount} bars)
                  </option>
                ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-slate-400">Research Rule</span>
            <select
              value={ruleType}
              onChange={(e) => setRuleType(e.target.value as BacktestRuleType)}
              className="w-full rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-white"
            >
              {(Object.keys(RULE_LABELS) as BacktestRuleType[]).map((key) => (
                <option key={key} value={key}>{RULE_LABELS[key]}</option>
              ))}
            </select>
          </label>

          <div className="grid grid-cols-2 gap-2">
            <label className="block space-y-1">
              <span className="text-slate-400">Forward Horizon (Bars)</span>
              <input
                type="number"
                min={1}
                max={15}
                value={horizonCandles}
                onChange={(e) => setHorizonCandles(Number(e.target.value) || 1)}
                className="w-full rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-white font-mono"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-slate-400">Train Split Ratio</span>
              <input
                type="number"
                step={0.05}
                min={0.4}
                max={0.85}
                value={trainRatio}
                onChange={(e) => setTrainRatio(Number(e.target.value) || 0.7)}
                className="w-full rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-white font-mono"
              />
            </label>
          </div>
        </div>

        <button
          type="submit"
          disabled={running}
          className="w-full min-h-[42px] rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white flex items-center justify-center gap-1.5"
        >
          <Play className="w-3.5 h-3.5" />
          <span>{running ? 'Running Chronological Test…' : 'Run Out-of-Sample Backtest'}</span>
        </button>
      </form>

      {/* Right Results & History */}
      <div className="lg:col-span-8 space-y-4">
        {active ? (
          <div className="rounded-2xl bg-[#0D1528] border border-slate-800/80 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-sm font-bold text-white">
                  {active.symbol} ({active.timeframe}) — {RULE_LABELS[active.ruleType]}
                </h3>
                <div className="text-[11px] font-mono text-slate-400">
                  Total Candles: {active.candleCount} · Train Context: {active.trainSampleSize} · Out-of-Sample Test: {active.testSampleSize}
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-xs font-mono text-blue-300">
                Horizon: +{active.horizonCandles} bar(s)
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 font-mono tabular-nums text-xs">
              <div className="rounded-xl bg-[#091020] border border-slate-800 p-3">
                <div className="text-slate-400 font-sans text-[11px]">Test Triggers (N)</div>
                <div className="text-lg font-bold text-white mt-0.5">{active.testSignalsTriggered}</div>
              </div>
              <div className="rounded-xl bg-[#091020] border border-slate-800 p-3">
                <div className="text-slate-400 font-sans text-[11px]">Dir. Accuracy</div>
                <div className="text-lg font-bold text-blue-300 mt-0.5">{active.directionalAccuracyPct}%</div>
              </div>
              <div className="rounded-xl bg-[#091020] border border-slate-800 p-3">
                <div className="text-slate-400 font-sans text-[11px]">Virtual Return</div>
                <div className={`text-lg font-bold mt-0.5 ${active.virtualCumulativeReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {active.virtualCumulativeReturnPct >= 0 ? '+' : ''}{active.virtualCumulativeReturnPct}%
                </div>
              </div>
              <div className="rounded-xl bg-[#091020] border border-slate-800 p-3">
                <div className="text-slate-400 font-sans text-[11px]">Max Drawdown</div>
                <div className="text-lg font-bold text-rose-300 mt-0.5">-{active.maxDrawdownPct}%</div>
              </div>
              <div className="rounded-xl bg-[#091020] border border-slate-800 p-3">
                <div className="text-slate-400 font-sans text-[11px]">MAE / RMSE %</div>
                <div className="text-sm font-bold text-slate-200 mt-1">
                  {active.maePct} / {active.rmsePct}
                </div>
              </div>
            </div>

            {/* Confusion Matrix & Equity Curve */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl bg-[#091020] border border-slate-800 p-3 space-y-2">
                <div className="text-xs font-semibold text-white">Directional Confusion Matrix</div>
                <div className="grid grid-cols-2 gap-2 text-xs font-mono tabular-nums text-center">
                  <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20">
                    <div className="text-[10px] text-emerald-300">True Up (TP)</div>
                    <div className="text-base font-bold text-white">{active.confusionMatrix.truePositive}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/20">
                    <div className="text-[10px] text-rose-300">False Up (FP)</div>
                    <div className="text-base font-bold text-white">{active.confusionMatrix.falsePositive}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/20">
                    <div className="text-[10px] text-rose-300">False Down (FN)</div>
                    <div className="text-base font-bold text-white">{active.confusionMatrix.falseNegative}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20">
                    <div className="text-[10px] text-emerald-300">True Down (TN)</div>
                    <div className="text-base font-bold text-white">{active.confusionMatrix.trueNegative}</div>
                  </div>
                </div>
              </div>

              <div className="rounded-xl bg-[#091020] border border-slate-800 p-3 space-y-2">
                <div className="text-xs font-semibold text-white">Out-of-Sample Virtual Equity Curve (%)</div>
                {active.equityCurve.length > 1 ? (() => {
                  const vals = active.equityCurve.map((p) => p.equityPct);
                  const minV = Math.min(0, ...vals);
                  const maxV = Math.max(0.01, ...vals);
                  const w = 360;
                  const h = 110;
                  const pathD = active.equityCurve
                    .map((pt, i) => {
                      const x = 10 + (i / (active.equityCurve.length - 1)) * (w - 20);
                      const y = h - 10 - ((pt.equityPct - minV) / Math.max(1e-6, maxV - minV)) * (h - 20);
                      return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
                    })
                    .join(' ');
                  return (
                    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-28 bg-[#070B14] rounded-lg">
                      <path d={pathD} fill="none" stroke="#38BDF8" strokeWidth={2} />
                    </svg>
                  );
                })() : (
                  <div className="h-28 flex items-center justify-center text-xs text-slate-500 border border-dashed border-slate-800 rounded-lg">
                    Insufficient triggers for curve
                  </div>
                )}
              </div>
            </div>

            <div className="rounded-xl bg-amber-500/10 border border-amber-500/20 p-3 text-[11px] text-amber-200/90 space-y-1">
              <div className="font-semibold">Assumptions & Statistical Limitations</div>
              {[...active.assumptions, ...active.limitations].map((line, i) => (
                <div key={i}>• {line}</div>
              ))}
            </div>
          </div>
        ) : (
          <div className="rounded-2xl bg-[#0D1528] border border-slate-800/80 p-10 text-center text-xs text-slate-500">
            Configure a historical dataset and rule on the left to evaluate out-of-sample performance.
          </div>
        )}

        {/* Saved Backtests List */}
        <div className="rounded-2xl bg-[#0D1528] border border-slate-800/80 p-4 space-y-2">
          <h4 className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
            Saved Backtesting Experiments ({backtests.length})
          </h4>
          <div className="space-y-2 max-h-56 overflow-y-auto">
            {backtests.map((bt) => (
              <button
                key={bt.id}
                type="button"
                onClick={() => setActive(bt)}
                className={`w-full text-left flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl border text-xs ${
                  active?.id === bt.id
                    ? 'bg-[#101C36] border-blue-500/60'
                    : 'bg-[#091020] border-slate-800 hover:border-slate-700'
                }`}
              >
                <div>
                  <span className="font-mono font-semibold text-white">{bt.symbol} · {bt.timeframe}</span>
                  <span className="text-slate-400 ml-2">{RULE_LABELS[bt.ruleType]}</span>
                </div>
                <div className="font-mono tabular-nums text-slate-300">
                  N={bt.testSignalsTriggered} · Acc={bt.directionalAccuracyPct}% · Ret={bt.virtualCumulativeReturnPct}%
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
