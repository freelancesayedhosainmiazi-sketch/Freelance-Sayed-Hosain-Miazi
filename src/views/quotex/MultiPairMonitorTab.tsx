import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  Maximize2,
  Minimize2,
  RefreshCw,
  Send,
  Sliders,
  Sparkles,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { MarkdownRenderer } from '../../components/MarkdownRenderer';
import type { HistoryMessageRecord } from '../../lib/historyTypes';
import type {
  DatasetRecord,
  HistoricalPatternAnalysis,
  IndicatorPeriodConfig,
  IndicatorSeriesResult,
  MarketCandle,
  MonitoredPair,
  SyncAuditReport,
} from '../../lib/quotexTypes';
import { DEFAULT_INDICATOR_CONFIG } from '../../lib/quotexTypes';
import { CandlestickChart } from './CandlestickChart';

interface PairResearchPayload {
  symbol: string;
  timeframe: string;
  pairMeta: MonitoredPair | null;
  candles: MarketCandle[];
  indicators: IndicatorSeriesResult;
  syncAudit: SyncAuditReport;
  patternAnalysis: HistoricalPatternAnalysis;
  datasets: DatasetRecord[];
}

interface MultiPairMonitorTabProps {
  pairs: MonitoredPair[];
  selectedSymbol: string;
  selectedModel: string;
  initialConversationId?: string | null;
  restoredMessages?: HistoryMessageRecord[];
  restoredTimeframe?: string;
  onSelectSymbol: (symbol: string) => void;
  onDataMutated: () => void;
}

export const MultiPairMonitorTab: React.FC<MultiPairMonitorTabProps> = ({
  pairs,
  selectedSymbol,
  selectedModel,
  initialConversationId,
  restoredMessages,
  restoredTimeframe,
  onSelectSymbol,
  onDataMutated,
}) => {
  const [miniData, setMiniData] = useState<
    Record<string, { candles: MarketCandle[]; indicators: IndicatorSeriesResult }>
  >({});
  const [detail, setDetail] = useState<PairResearchPayload | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [fullScreen, setFullScreen] = useState(false);

  const [timeframeOverride, setTimeframeOverride] = useState<string>(restoredTimeframe || '');
  const [datasetId, setDatasetId] = useState<string>('');
  const [compareDatasetId, setCompareDatasetId] = useState<string>('');

  // Chart Display & Indicator Controls
  const [showSma, setShowSma] = useState(true);
  const [showEma, setShowEma] = useState(true);
  const [showBollinger, setShowBollinger] = useState(false);
  const [showSR, setShowSR] = useState(true);
  const [subchart, setSubchart] = useState<'none' | 'rsi' | 'macd' | 'stochastic' | 'adx'>('rsi');
  const [indCfg, setIndCfg] = useState<IndicatorPeriodConfig>({ ...DEFAULT_INDICATOR_CONFIG });
  const [showCfgPanel, setShowCfgPanel] = useState(false);

  // AI Research Assistant State
  const [conversationId, setConversationId] = useState<string | null>(
    initialConversationId || null
  );
  const [aiHistory, setAiHistory] = useState<HistoryMessageRecord[]>(restoredMessages || []);
  const [question, setQuestion] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiAnswer, setAiAnswer] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  useEffect(() => {
    setConversationId(initialConversationId || null);
    setAiHistory(restoredMessages || []);
    if (restoredTimeframe) setTimeframeOverride(restoredTimeframe);
    if (restoredMessages && restoredMessages.length > 0) {
      const lastAssistant = [...restoredMessages]
        .reverse()
        .find((m) => m.role === 'assistant');
      setAiAnswer(lastAssistant?.content || null);
    }
  }, [initialConversationId, restoredMessages, restoredTimeframe]);

  // Pattern Analysis Trigger State
  const [patternLoading, setPatternLoading] = useState(false);

  const loadMiniCards = useCallback(async () => {
    const results: Record<string, { candles: MarketCandle[]; indicators: IndicatorSeriesResult }> = {};
    await Promise.all(
      pairs.map(async (p) => {
        try {
          const res = await apiRequest<PairResearchPayload>(
            `/api/quotex/pairs/${encodeURIComponent(p.symbol)}/research?timeframe=${encodeURIComponent(
              p.timeframe
            )}&limit=60`
          );
          results[p.symbol] = { candles: res.candles, indicators: res.indicators };
        } catch {
          // ignore card fetch error individually
        }
      })
    );
    setMiniData(results);
  }, [pairs]);

  const loadSelectedPairDetail = useCallback(async () => {
    if (!selectedSymbol) return;
    setDetailLoading(true);
    try {
      const pairObj = pairs.find((p) => p.symbol === selectedSymbol);
      const tf = timeframeOverride || pairObj?.timeframe || '1m';
      const qs = new URLSearchParams({ timeframe: tf, limit: '300' });
      if (datasetId) qs.set('datasetId', datasetId);
      if (compareDatasetId) qs.set('compareDatasetId', compareDatasetId);

      const res = await apiRequest<PairResearchPayload>(
        `/api/quotex/pairs/${encodeURIComponent(selectedSymbol)}/research?${qs.toString()}`
      );
      setDetail(res);
    } catch {
      setDetail(null);
    } finally {
      setDetailLoading(false);
    }
  }, [selectedSymbol, pairs, timeframeOverride, datasetId, compareDatasetId]);

  useEffect(() => {
    void loadMiniCards();
  }, [loadMiniCards]);

  useEffect(() => {
    void loadSelectedPairDetail();
  }, [loadSelectedPairDetail]);

  const handleComputeCustomIndicators = async () => {
    if (!detail) return;
    setDetailLoading(true);
    try {
      const res = await apiRequest<{ indicators: IndicatorSeriesResult }>('/api/quotex/indicators/compute', {
        method: 'POST',
        body: {
          symbol: detail.symbol,
          timeframe: detail.timeframe,
          datasetId: datasetId || undefined,
          config: indCfg,
        },
      });
      setDetail((prev) => (prev ? { ...prev, indicators: res.indicators } : prev));
    } finally {
      setDetailLoading(false);
    }
  };

  const handleSavePatternResearch = async () => {
    if (!detail) return;
    setPatternLoading(true);
    try {
      const res = await apiRequest<{ analysis: HistoricalPatternAnalysis }>('/api/quotex/patterns/analyze', {
        method: 'POST',
        body: {
          symbol: detail.symbol,
          timeframe: detail.timeframe,
          datasetId: datasetId || undefined,
        },
      });
      setDetail((prev) => (prev ? { ...prev, patternAnalysis: res.analysis } : prev));
      onDataMutated();
    } finally {
      setPatternLoading(false);
    }
  };

  const handleAskAi = async (customPrompt?: string) => {
    const q = (customPrompt ?? question).trim();
    if (!q || !detail) return;
    setAiLoading(true);
    setAiError(null);
    try {
      const res = await apiRequest<{
        conversationId?: string;
        session: { responseMarkdown: string };
      }>('/api/quotex/ai/ask', {
        method: 'POST',
        body: {
          symbol: detail.symbol,
          timeframe: detail.timeframe,
          datasetId: datasetId || undefined,
          question: q,
          model: selectedModel,
          conversationId: conversationId || undefined,
        },
      });
      if (res.conversationId) setConversationId(res.conversationId);
      const nowIso = new Date().toISOString();
      setAiHistory((prev) => [
        ...prev,
        {
          id: `qx-u-${Date.now()}`,
          conversationId: res.conversationId || conversationId || 'pending',
          role: 'user',
          content: q,
          messageType: 'research',
          createdAt: nowIso,
          model: selectedModel,
          metadata: {},
          status: 'completed',
          seq: prev.length + 1,
        },
        {
          id: `qx-a-${Date.now() + 1}`,
          conversationId: res.conversationId || conversationId || 'pending',
          role: 'assistant',
          content: res.session.responseMarkdown,
          messageType: 'research',
          createdAt: nowIso,
          model: selectedModel,
          metadata: {},
          status: 'completed',
          seq: prev.length + 2,
        },
      ]);
      setAiAnswer(res.session.responseMarkdown);
      if (!customPrompt) setQuestion('');
      onDataMutated();
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'AI Research query failed.');
    } finally {
      setAiLoading(false);
    }
  };

  const quickQuestions = [
    'Explain the current chart structure and trend slope from the stored candles.',
    'What do the RSI, MACD, and ADX values currently indicate, including limitations?',
    'What historical candle patterns appeared in this dataset and what is their sample size?',
    'Is the available dataset quality and 1m synchronization sufficient for reliable research?',
  ];

  return (
    <div className="space-y-5">
      {/* 5-Pair Simultaneous Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3">
        {pairs.map((p) => {
          const card = miniData[p.symbol];
          const isSelected = p.symbol === selectedSymbol;
          const latest = card?.indicators.latest;

          return (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                onSelectSymbol(p.symbol);
                setTimeframeOverride('');
                setDatasetId('');
                setCompareDatasetId('');
                setAiAnswer(null);
              }}
              className={`text-left rounded-2xl p-3.5 border transition-all space-y-2.5 ${
                isSelected
                  ? 'bg-[#101C36] border-blue-500/70 shadow-[0_0_24px_rgba(37,99,235,0.18)]'
                  : 'bg-[#0D1528] border-slate-800/80 hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="font-mono font-bold text-sm text-white">{p.symbol}</div>
                  <div className="text-[10.5px] text-slate-400">
                    {p.timeframe} · {p.connectionStatus}
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-mono font-bold text-sm tabular-nums text-white">
                    {p.lastPrice !== null ? p.lastPrice.toFixed(p.symbol.includes('JPY') ? 3 : 5) : '—'}
                  </div>
                  <div className="text-[10px] font-mono text-slate-500">
                    {p.syncStatus === 'Verified Sync' ? 'Synced' : 'Ref Feed'}
                  </div>
                </div>
              </div>

              <CandlestickChart candles={card?.candles || []} compact />

              <div className="grid grid-cols-3 gap-1.5 text-[10.5px] font-mono tabular-nums pt-0.5">
                <div className="bg-slate-900/80 rounded-lg px-2 py-1">
                  <span className="text-slate-500 block text-[9.5px]">RSI(14)</span>
                  <span className="text-slate-200">{latest?.rsi ?? '—'}</span>
                </div>
                <div className="bg-slate-900/80 rounded-lg px-2 py-1">
                  <span className="text-slate-500 block text-[9.5px]">Trend</span>
                  <span className="text-slate-200 truncate block">
                    {latest?.trendLabel === 'Bullish Slope'
                      ? 'Up'
                      : latest?.trendLabel === 'Bearish Slope'
                        ? 'Down'
                        : 'Flat'}
                  </span>
                </div>
                <div className="bg-slate-900/80 rounded-lg px-2 py-1">
                  <span className="text-slate-500 block text-[9.5px]">Vol</span>
                  <span className="text-slate-200 truncate block">
                    {latest?.volatilityLabel === 'Insufficient Data' ? '—' : latest?.volatilityLabel}
                  </span>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Single-Pair Deep Research Workbench */}
      <div
        className={
          fullScreen
            ? 'fixed inset-0 z-50 bg-[#070B14] overflow-y-auto p-4 sm:p-6 space-y-5'
            : 'rounded-2xl bg-[#0D1528] border border-slate-800/80 p-4 sm:p-5 space-y-5'
        }
      >
        {/* Workbench Toolbar */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-800/80">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-display text-lg font-bold text-white font-mono">
              {selectedSymbol} Research Workbench
            </h2>
            {detail && (
              <span
                className={`px-2 py-0.5 rounded-md text-[11px] font-medium border ${
                  detail.syncAudit.comparativeAnalysisPaused
                    ? 'bg-amber-500/10 text-amber-300 border-amber-500/30'
                    : 'bg-blue-500/10 text-blue-300 border-blue-500/30'
                }`}
              >
                {detail.syncAudit.syncStatus}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={timeframeOverride || detail?.timeframe || '1m'}
              onChange={(e) => setTimeframeOverride(e.target.value)}
              aria-label="Select timeframe"
              className="min-h-[36px] rounded-xl bg-slate-900 border border-slate-700 px-2.5 text-xs text-slate-200"
            >
              <option value="1m">1m (One-Minute)</option>
              <option value="5m">5m</option>
              <option value="15m">15m</option>
              <option value="1h">1h</option>
              <option value="1d">1d (Daily Reference)</option>
            </select>

            <select
              value={datasetId}
              onChange={(e) => setDatasetId(e.target.value)}
              aria-label="Select primary dataset"
              className="min-h-[36px] rounded-xl bg-slate-900 border border-slate-700 px-2.5 text-xs text-slate-200 max-w-[200px]"
            >
              <option value="">All Stored Candles ({selectedSymbol})</option>
              {(detail?.datasets || []).map((ds) => (
                <option key={ds.id} value={ds.id}>
                  {ds.name} ({ds.candleCount})
                </option>
              ))}
            </select>

            <select
              value={compareDatasetId}
              onChange={(e) => setCompareDatasetId(e.target.value)}
              aria-label="Compare against second feed"
              className="min-h-[36px] rounded-xl bg-slate-900 border border-slate-700 px-2.5 text-xs text-slate-200 max-w-[190px]"
            >
              <option value="">No Cross-Feed Comparison</option>
              {(detail?.datasets || [])
                .filter((ds) => ds.id !== datasetId)
                .map((ds) => (
                  <option key={ds.id} value={ds.id}>
                    Compare: {ds.name}
                  </option>
                ))}
            </select>

            <button
              type="button"
              onClick={() => setShowCfgPanel((v) => !v)}
              className="min-h-[36px] px-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 flex items-center gap-1.5"
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Periods</span>
            </button>

            <button
              type="button"
              onClick={() => void loadSelectedPairDetail()}
              className="min-h-[36px] px-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 flex items-center gap-1"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${detailLoading ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => setFullScreen((v) => !v)}
              aria-label="Toggle full screen"
              className="min-h-[36px] px-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
            >
              {fullScreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {/* Configurable Indicator Period Inputs */}
        {showCfgPanel && (
          <div className="rounded-xl bg-[#091020] border border-slate-800 p-3 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 text-xs">
            {(
              [
                ['RSI Period', 'rsiPeriod'],
                ['MACD Fast', 'macdFast'],
                ['MACD Slow', 'macdSlow'],
                ['SMA Period', 'smaPeriod'],
                ['EMA Fast', 'emaFast'],
                ['EMA Slow', 'emaSlow'],
                ['ADX Period', 'adxPeriod'],
              ] as const
            ).map(([label, key]) => (
              <label key={key} className="space-y-1">
                <span className="text-[11px] text-slate-400 block">{label}</span>
                <input
                  type="number"
                  min={2}
                  max={200}
                  value={indCfg[key]}
                  onChange={(e) => setIndCfg((prev) => ({ ...prev, [key]: Number(e.target.value) || 14 }))}
                  className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2 py-1 text-white font-mono"
                />
              </label>
            ))}
            <div className="flex items-end">
              <button
                type="button"
                onClick={() => void handleComputeCustomIndicators()}
                className="w-full py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium"
              >
                Recalculate
              </button>
            </div>
          </div>
        )}

        {/* Overlay & Subchart Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900/90 border border-slate-800 cursor-pointer">
              <input type="checkbox" checked={showSma} onChange={(e) => setShowSma(e.target.checked)} />
              <span className="text-amber-300">SMA({indCfg.smaPeriod})</span>
            </label>
            <label className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900/90 border border-slate-800 cursor-pointer">
              <input type="checkbox" checked={showEma} onChange={(e) => setShowEma(e.target.checked)} />
              <span className="text-sky-300">EMA({indCfg.emaFast}/{indCfg.emaSlow})</span>
            </label>
            <label className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900/90 border border-slate-800 cursor-pointer">
              <input type="checkbox" checked={showBollinger} onChange={(e) => setShowBollinger(e.target.checked)} />
              <span className="text-indigo-300">Bollinger(20,2)</span>
            </label>
            <label className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900/90 border border-slate-800 cursor-pointer">
              <input type="checkbox" checked={showSR} onChange={(e) => setShowSR(e.target.checked)} />
              <span className="text-emerald-300">Support / Resistance</span>
            </label>
          </div>

          <div className="flex items-center gap-1.5">
            {(['rsi', 'macd', 'stochastic', 'adx', 'none'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setSubchart(mode)}
                className={`px-2.5 py-1 rounded-lg uppercase font-mono text-[11px] ${
                  subchart === mode
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>

        {/* Interactive Chart */}
        <CandlestickChart
          candles={detail?.candles || []}
          indicators={detail?.indicators || null}
          showSma={showSma}
          showEma={showEma}
          showBollinger={showBollinger}
          showSupportResistance={showSR}
          subchartMode={subchart}
        />

        {/* Real Calculated Indicator Metrics */}
        {detail && (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
            {[
              ['RSI(14)', detail.indicators.latest.rsi],
              ['MACD', detail.indicators.latest.macdLine],
              ['EMA Fast', detail.indicators.latest.emaFast],
              ['EMA Slow', detail.indicators.latest.emaSlow],
              ['BB Upper', detail.indicators.latest.bbUpper],
              ['ATR(14)', detail.indicators.latest.atr],
              ['Stoch %K', detail.indicators.latest.stochK],
              ['ADX(14)', detail.indicators.latest.adx],
            ].map(([name, val]) => (
              <div key={String(name)} className="rounded-xl bg-[#091020] border border-slate-800/80 p-2.5">
                <div className="text-[10.5px] text-slate-400">{name}</div>
                <div className="font-mono text-sm font-semibold text-white tabular-nums mt-0.5">
                  {val !== null && val !== undefined ? val : 'N/A'}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Insufficient Indicator Notices */}
        {detail && detail.indicators.insufficientDataWarnings.length > 0 && (
          <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-3 text-xs text-amber-200 space-y-1">
            {detail.indicators.insufficientDataWarnings.map((w, i) => (
              <div key={i}>• {w}</div>
            ))}
          </div>
        )}

        {/* 1m Sync Audit + Pattern Research + Grounded AI Assistant */}
        {detail && (
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            {/* 1-Minute Candle Sync & Feed Parity */}
            <div className="rounded-xl bg-[#091020] border border-slate-800/80 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-white">1m Synchronization & Audit</h3>
                {detail.syncAudit.comparativeAnalysisPaused ? (
                  <AlertCircle className="w-4 h-4 text-amber-400" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                )}
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs font-mono tabular-nums">
                <div className="p-2 rounded-lg bg-slate-900/80">
                  <span className="text-[10px] text-slate-500 block">Stored Candles</span>
                  <span className="text-white font-semibold">{detail.syncAudit.totalCandles}</span>
                </div>
                <div className="p-2 rounded-lg bg-slate-900/80">
                  <span className="text-[10px] text-slate-500 block">Missing Intervals</span>
                  <span className={detail.syncAudit.missingIntervalsCount > 0 ? 'text-amber-300 font-semibold' : 'text-emerald-300 font-semibold'}>
                    {detail.syncAudit.missingIntervalsCount}
                  </span>
                </div>
                <div className="p-2 rounded-lg bg-slate-900/80">
                  <span className="text-[10px] text-slate-500 block">Latest Age</span>
                  <span className="text-slate-200">
                    {detail.syncAudit.latestAgeMinutes !== null ? `${detail.syncAudit.latestAgeMinutes}m` : '—'}
                  </span>
                </div>
                <div className="p-2 rounded-lg bg-slate-900/80">
                  <span className="text-[10px] text-slate-500 block">Unaligned TS</span>
                  <span className="text-slate-200">{detail.syncAudit.nonAlignedTimestampsCount}</span>
                </div>
              </div>

              {detail.syncAudit.feedComparison && (
                <div className="rounded-lg bg-indigo-500/10 border border-indigo-500/25 p-2.5 text-[11px] space-y-1 font-mono">
                  <div className="text-indigo-200 font-semibold">Cross-Feed Comparison Result</div>
                  <div className="text-slate-300">
                    Overlapping UTC bars: {detail.syncAudit.feedComparison.overlappingMinutes}
                  </div>
                  <div className="text-slate-300">
                    Mean Abs Diff: {detail.syncAudit.feedComparison.meanAbsPriceDiff} | Price Mismatches: {detail.syncAudit.feedComparison.priceMismatchCount}
                  </div>
                </div>
              )}

              <div className="space-y-1.5 text-[11px] text-slate-400">
                {detail.syncAudit.warnings.map((w, i) => (
                  <div key={i} className="leading-relaxed">• {w}</div>
                ))}
              </div>
            </div>

            {/* Historical Pattern Research Engine */}
            <div className="rounded-xl bg-[#091020] border border-slate-800/80 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-white">Historical Pattern Research</h3>
                  <p className="text-[11px] text-slate-400">
                    Chronological split (60% Train / 20% Val / 20% Test) · Zero look-ahead
                  </p>
                </div>
                <button
                  type="button"
                  disabled={patternLoading}
                  onClick={() => void handleSavePatternResearch()}
                  className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-[11px] font-medium text-white shrink-0"
                >
                  {patternLoading ? 'Saving…' : 'Save Snapshot'}
                </button>
              </div>

              <div className="text-xs flex flex-wrap gap-2">
                <span className="px-2 py-1 rounded bg-slate-900 border border-slate-800 text-slate-200">
                  Regime: <strong>{detail.patternAnalysis.currentRegime.trend}</strong>
                </span>
                <span className="px-2 py-1 rounded bg-slate-900 border border-slate-800 text-slate-200">
                  Volatility: <strong>{detail.patternAnalysis.currentRegime.volatility}</strong>
                </span>
                <span className="px-2 py-1 rounded bg-slate-900 border border-slate-800 text-slate-200">
                  Quality: <strong>{detail.patternAnalysis.datasetQualityScore}</strong>
                </span>
              </div>

              {detail.patternAnalysis.patterns.length > 0 ? (
                <div className="space-y-2 max-h-[210px] overflow-y-auto pr-1">
                  {detail.patternAnalysis.patterns.map((pat) => (
                    <div
                      key={pat.patternName}
                      className="rounded-lg bg-slate-900/80 border border-slate-800/80 p-2.5 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-white">{pat.patternName}</span>
                        <span className="font-mono text-[11px] text-blue-300">
                          n={pat.occurrencesTotal} {pat.lowSampleWarning ? '(Low N)' : ''}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-400">
                        +1 bar Up: {pat.horizon1UpRate ?? '—'}% · +3 bars Up: {pat.horizon3UpRate ?? '—'}% · +5 bars Up: {pat.horizon5UpRate ?? '—'}%
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-xs text-slate-500 py-4 text-center border border-dashed border-slate-800 rounded-lg">
                  Need more candle bars to detect historical patterns.
                </div>
              )}

              <div className="text-[10.5px] text-amber-300/80 leading-relaxed">
                {detail.patternAnalysis.disclaimer}
              </div>
            </div>

            {/* Grounded AI Research Assistant */}
            <div className="rounded-xl bg-[#091020] border border-slate-800/80 p-4 flex flex-col justify-between gap-3">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Bot className="w-4 h-4 text-blue-400" />
                    <h3 className="text-sm font-semibold text-white">AI Research Assistant</h3>
                  </div>
                  <span className="text-[10.5px] font-mono text-emerald-300">FREE_ONLY</span>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Grounded in {detail.symbol} ({detail.timeframe}) stored candles & computed indicators. No BUY/SELL calls or next-candle guarantees.
                </p>

                <div className="flex flex-wrap gap-1.5">
                  {quickQuestions.map((qp, idx) => (
                    <button
                      key={idx}
                      type="button"
                      disabled={aiLoading}
                      onClick={() => void handleAskAi(qp)}
                      className="text-left text-[10.5px] px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 transition-colors"
                    >
                      <Sparkles className="w-3 h-3 inline mr-1 text-indigo-400" />
                      {qp.slice(0, 48)}…
                    </button>
                  ))}
                </div>
              </div>

              {aiError && (
                <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 p-2.5 text-xs text-rose-200">
                  {aiError}
                </div>
              )}

              {aiHistory.length > 2 && (
                <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 p-2.5 max-h-[160px] overflow-y-auto space-y-2 text-[11px]">
                  <div className="text-slate-400 font-medium">
                    Saved Thread ({aiHistory.length} turns)
                  </div>
                  {aiHistory.slice(0, -1).map((m) => (
                    <div key={m.id} className={m.role === 'user' ? 'text-blue-300' : 'text-slate-300'}>
                      <span className="font-mono uppercase text-[10px] text-slate-500 mr-1">
                        {m.role}:
                      </span>
                      <span>{m.content.slice(0, 220)}{m.content.length > 220 ? '…' : ''}</span>
                    </div>
                  ))}
                </div>
              )}

              {aiAnswer && (
                <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-3 max-h-[220px] overflow-y-auto text-xs">
                  <MarkdownRenderer content={aiAnswer} />
                </div>
              )}

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !aiLoading) void handleAskAi();
                  }}
                  placeholder={`Ask educational question on ${detail.symbol}…`}
                  className="flex-1 min-h-[38px] rounded-xl bg-slate-900 border border-slate-700 px-3 text-xs text-white placeholder:text-slate-500"
                />
                <button
                  type="button"
                  disabled={aiLoading || !question.trim()}
                  onClick={() => void handleAskAi()}
                  className="min-h-[38px] px-3 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium flex items-center gap-1"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{aiLoading ? '…' : 'Ask'}</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
