import React, { useMemo, useState } from 'react';
import type { IndicatorSeriesResult, MarketCandle } from '../../lib/quotexTypes';

interface CandlestickChartProps {
  candles: MarketCandle[];
  indicators?: IndicatorSeriesResult | null;
  compact?: boolean;
  showSma?: boolean;
  showEma?: boolean;
  showBollinger?: boolean;
  showSupportResistance?: boolean;
  subchartMode?: 'none' | 'rsi' | 'macd' | 'stochastic' | 'adx';
}

export const CandlestickChart: React.FC<CandlestickChartProps> = ({
  candles,
  indicators,
  compact = false,
  showSma = true,
  showEma = true,
  showBollinger = false,
  showSupportResistance = true,
  subchartMode = 'none',
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const visibleCandles = useMemo(() => {
    const maxBars = compact ? 36 : 90;
    return candles.slice(-maxBars);
  }, [candles, compact]);

  const offset = candles.length - visibleCandles.length;

  const { minPrice, maxPrice } = useMemo(() => {
    if (visibleCandles.length === 0) return { minPrice: 0, maxPrice: 1 };
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < visibleCandles.length; i++) {
      const c = visibleCandles[i];
      if (c.low < min) min = c.low;
      if (c.high > max) max = c.high;
      if (showBollinger && indicators) {
        const idx = offset + i;
        const u = indicators.bbUpper[idx];
        const l = indicators.bbLower[idx];
        if (u !== null && u !== undefined && u > max) max = u;
        if (l !== null && l !== undefined && l < min) min = l;
      }
    }
    const pad = Math.max(1e-6, (max - min) * 0.08);
    return { minPrice: min - pad, maxPrice: max + pad };
  }, [visibleCandles, indicators, offset, showBollinger]);

  if (visibleCandles.length === 0) {
    return (
      <div
        className={`w-full flex items-center justify-center rounded-xl border border-slate-800/80 bg-[#070B14] text-slate-500 text-xs ${
          compact ? 'h-[108px]' : 'h-[280px]'
        }`}
      >
        No candle data stored yet for this pair / timeframe
      </div>
    );
  }

  const width = compact ? 320 : 860;
  const priceHeight = compact ? 104 : 270;
  const padX = compact ? 8 : 54;
  const padY = compact ? 8 : 16;
  const plotW = width - (compact ? padX * 2 : padX + 16);
  const plotH = priceHeight - padY * 2;
  const stepX = plotW / Math.max(1, visibleCandles.length);
  const bodyW = Math.max(compact ? 3 : 4, Math.min(compact ? 7 : 10, stepX * 0.64));

  const yForPrice = (p: number) => {
    const ratio = (p - minPrice) / Math.max(1e-9, maxPrice - minPrice);
    return padY + plotH - ratio * plotH;
  };

  const xForIdx = (i: number) => (compact ? padX : 12) + i * stepX + stepX / 2;

  const buildLinePath = (series: Array<number | null> | undefined) => {
    if (!series) return '';
    let d = '';
    for (let i = 0; i < visibleCandles.length; i++) {
      const v = series[offset + i];
      if (v === null || v === undefined) continue;
      const x = xForIdx(i).toFixed(1);
      const y = yForPrice(v).toFixed(1);
      d += d ? ` L ${x} ${y}` : `M ${x} ${y}`;
    }
    return d;
  };

  const decimals = visibleCandles[0].close > 20 ? 3 : 5;
  const hovered = hoverIdx !== null ? visibleCandles[hoverIdx] : null;

  // Subchart rendering values
  const subH = subchartMode !== 'none' && !compact ? 98 : 0;

  return (
    <div className="w-full space-y-2">
      {!compact && hovered && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-slate-900/90 border border-slate-800 text-[11.5px] font-mono tabular-nums text-slate-300">
          <span className="text-slate-400">{hovered.candleStartTs.replace('T', ' ').slice(0, 19)} UTC</span>
          <div className="flex flex-wrap items-center gap-3">
            <span>O: <strong className="text-white">{hovered.open.toFixed(decimals)}</strong></span>
            <span>H: <strong className="text-emerald-300">{hovered.high.toFixed(decimals)}</strong></span>
            <span>L: <strong className="text-rose-300">{hovered.low.toFixed(decimals)}</strong></span>
            <span>C: <strong className="text-white">{hovered.close.toFixed(decimals)}</strong></span>
          </div>
        </div>
      )}

      <div className="relative w-full rounded-xl bg-[#070B14] border border-slate-800/80 overflow-hidden">
        <svg
          viewBox={`0 0 ${width} ${priceHeight}`}
          className="w-full h-auto block select-none"
          onMouseLeave={() => setHoverIdx(null)}
        >
          {/* Horizontal price gridlines */}
          {!compact &&
            [0, 0.25, 0.5, 0.75, 1].map((t) => {
              const p = minPrice + (maxPrice - minPrice) * (1 - t);
              const y = padY + t * plotH;
              return (
                <g key={t}>
                  <line
                    x1={10}
                    y1={y}
                    x2={width - padX}
                    y2={y}
                    stroke="#1E293B"
                    strokeDasharray="3 3"
                    strokeWidth={0.8}
                  />
                  <text
                    x={width - padX + 6}
                    y={y + 3}
                    fill="#64748B"
                    fontSize="9.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {p.toFixed(decimals)}
                  </text>
                </g>
              );
            })}

          {/* Support / Resistance Levels */}
          {!compact &&
            showSupportResistance &&
            indicators &&
            [...indicators.supportLevels, ...indicators.resistanceLevels].map((lvl, idx) => {
              if (lvl.price < minPrice || lvl.price > maxPrice) return null;
              const y = yForPrice(lvl.price);
              const color = lvl.type === 'support' ? '#10B981' : '#F43F5E';
              return (
                <line
                  key={`${lvl.type}-${idx}`}
                  x1={10}
                  y1={y}
                  x2={width - padX}
                  y2={y}
                  stroke={color}
                  strokeOpacity={0.45}
                  strokeDasharray="5 4"
                  strokeWidth={1}
                />
              );
            })}

          {/* Bollinger Bands */}
          {!compact && showBollinger && indicators && (
            <>
              <path d={buildLinePath(indicators.bbUpper)} fill="none" stroke="#818CF8" strokeWidth={1.1} strokeOpacity={0.7} />
              <path d={buildLinePath(indicators.bbLower)} fill="none" stroke="#818CF8" strokeWidth={1.1} strokeOpacity={0.7} />
            </>
          )}

          {/* SMA & EMA overlays */}
          {!compact && showSma && indicators && (
            <path d={buildLinePath(indicators.sma)} fill="none" stroke="#F59E0B" strokeWidth={1.2} strokeOpacity={0.8} />
          )}
          {!compact && showEma && indicators && (
            <>
              <path d={buildLinePath(indicators.emaFast)} fill="none" stroke="#38BDF8" strokeWidth={1.3} />
              <path d={buildLinePath(indicators.emaSlow)} fill="none" stroke="#A855F7" strokeWidth={1.3} />
            </>
          )}

          {/* Candlesticks */}
          {visibleCandles.map((c, i) => {
            const x = xForIdx(i);
            const yHigh = yForPrice(c.high);
            const yLow = yForPrice(c.low);
            const yOpen = yForPrice(c.open);
            const yClose = yForPrice(c.close);
            const bullish = c.close >= c.open;
            const color = bullish ? '#10B981' : '#F43F5E';
            const top = Math.min(yOpen, yClose);
            const h = Math.max(1.5, Math.abs(yClose - yOpen));

            return (
              <g
                key={c.id || c.candleStartTs}
                onMouseEnter={() => !compact && setHoverIdx(i)}
                className="cursor-crosshair"
              >
                {hoverIdx === i && !compact && (
                  <line
                    x1={x}
                    y1={padY}
                    x2={x}
                    y2={priceHeight - padY}
                    stroke="#334155"
                    strokeWidth={1}
                  />
                )}
                <line x1={x} y1={yHigh} x2={x} y2={yLow} stroke={color} strokeWidth={compact ? 1 : 1.2} />
                <rect
                  x={x - bodyW / 2}
                  y={top}
                  width={bodyW}
                  height={h}
                  rx={1}
                  fill={color}
                  fillOpacity={0.92}
                />
              </g>
            );
          })}
        </svg>
      </div>

      {/* Oscillator / Indicator Subchart */}
      {subH > 0 && indicators && (
        <div className="rounded-xl bg-[#070B14] border border-slate-800/80 p-2">
          <div className="flex items-center justify-between text-[11px] text-slate-400 px-1 mb-1">
            <span className="font-medium uppercase tracking-wider text-indigo-300">
              {subchartMode === 'rsi' && `RSI (${indicators.config.rsiPeriod})`}
              {subchartMode === 'macd' && `MACD (${indicators.config.macdFast}, ${indicators.config.macdSlow}, ${indicators.config.macdSignal})`}
              {subchartMode === 'stochastic' && `Stochastic (${indicators.config.stochK}, ${indicators.config.stochD})`}
              {subchartMode === 'adx' && `ADX (${indicators.config.adxPeriod})`}
            </span>
            <span className="font-mono tabular-nums text-slate-300">
              {subchartMode === 'rsi' && `Latest: ${indicators.latest.rsi ?? 'N/A'}`}
              {subchartMode === 'macd' && `Hist: ${indicators.latest.macdHistogram ?? 'N/A'}`}
              {subchartMode === 'stochastic' && `%K: ${indicators.latest.stochK ?? 'N/A'} | %D: ${indicators.latest.stochD ?? 'N/A'}`}
              {subchartMode === 'adx' && `ADX: ${indicators.latest.adx ?? 'N/A'}`}
            </span>
          </div>
          <svg viewBox={`0 0 ${width} ${subH}`} className="w-full h-auto block">
            {subchartMode === 'rsi' && (() => {
              const yVal = (v: number) => 8 + (subH - 16) * (1 - v / 100);
              let d = '';
              visibleCandles.forEach((_, i) => {
                const v = indicators.rsi[offset + i];
                if (v === null || v === undefined) return;
                d += d ? ` L ${xForIdx(i).toFixed(1)} ${yVal(v).toFixed(1)}` : `M ${xForIdx(i).toFixed(1)} ${yVal(v).toFixed(1)}`;
              });
              return (
                <>
                  <line x1={10} y1={yVal(70)} x2={width - padX} y2={yVal(70)} stroke="#F43F5E" strokeOpacity={0.35} strokeDasharray="3 3" />
                  <line x1={10} y1={yVal(30)} x2={width - padX} y2={yVal(30)} stroke="#10B981" strokeOpacity={0.35} strokeDasharray="3 3" />
                  <path d={d} fill="none" stroke="#38BDF8" strokeWidth={1.6} />
                </>
              );
            })()}
            {subchartMode === 'stochastic' && (() => {
              const yVal = (v: number) => 8 + (subH - 16) * (1 - v / 100);
              let dk = '';
              let dd = '';
              visibleCandles.forEach((_, i) => {
                const vk = indicators.stochK[offset + i];
                const vd = indicators.stochD[offset + i];
                if (vk !== null && vk !== undefined) {
                  dk += dk ? ` L ${xForIdx(i).toFixed(1)} ${yVal(vk).toFixed(1)}` : `M ${xForIdx(i).toFixed(1)} ${yVal(vk).toFixed(1)}`;
                }
                if (vd !== null && vd !== undefined) {
                  dd += dd ? ` L ${xForIdx(i).toFixed(1)} ${yVal(vd).toFixed(1)}` : `M ${xForIdx(i).toFixed(1)} ${yVal(vd).toFixed(1)}`;
                }
              });
              return (
                <>
                  <line x1={10} y1={yVal(80)} x2={width - padX} y2={yVal(80)} stroke="#F43F5E" strokeOpacity={0.35} strokeDasharray="3 3" />
                  <line x1={10} y1={yVal(20)} x2={width - padX} y2={yVal(20)} stroke="#10B981" strokeOpacity={0.35} strokeDasharray="3 3" />
                  <path d={dk} fill="none" stroke="#38BDF8" strokeWidth={1.5} />
                  <path d={dd} fill="none" stroke="#A855F7" strokeWidth={1.4} />
                </>
              );
            })()}
            {subchartMode === 'adx' && (() => {
              const yVal = (v: number) => 8 + (subH - 16) * (1 - Math.min(100, v) / 100);
              let d = '';
              visibleCandles.forEach((_, i) => {
                const v = indicators.adx[offset + i];
                if (v === null || v === undefined) return;
                d += d ? ` L ${xForIdx(i).toFixed(1)} ${yVal(v).toFixed(1)}` : `M ${xForIdx(i).toFixed(1)} ${yVal(v).toFixed(1)}`;
              });
              return (
                <>
                  <line x1={10} y1={yVal(25)} x2={width - padX} y2={yVal(25)} stroke="#818CF8" strokeOpacity={0.4} strokeDasharray="3 3" />
                  <path d={d} fill="none" stroke="#F59E0B" strokeWidth={1.6} />
                </>
              );
            })()}
            {subchartMode === 'macd' && (() => {
              const vals: number[] = [];
              visibleCandles.forEach((_, i) => {
                const m = indicators.macdLine[offset + i];
                const s = indicators.macdSignal[offset + i];
                const h = indicators.macdHistogram[offset + i];
                if (m !== null && m !== undefined) vals.push(m);
                if (s !== null && s !== undefined) vals.push(s);
                if (h !== null && h !== undefined) vals.push(h);
              });
              const maxAbs = Math.max(1e-6, ...vals.map((v) => Math.abs(v)));
              const yVal = (v: number) => subH / 2 - (v / maxAbs) * (subH / 2 - 10);
              let dm = '';
              let ds = '';
              visibleCandles.forEach((_, i) => {
                const m = indicators.macdLine[offset + i];
                const s = indicators.macdSignal[offset + i];
                if (m !== null && m !== undefined) {
                  dm += dm ? ` L ${xForIdx(i).toFixed(1)} ${yVal(m).toFixed(1)}` : `M ${xForIdx(i).toFixed(1)} ${yVal(m).toFixed(1)}`;
                }
                if (s !== null && s !== undefined) {
                  ds += ds ? ` L ${xForIdx(i).toFixed(1)} ${yVal(s).toFixed(1)}` : `M ${xForIdx(i).toFixed(1)} ${yVal(s).toFixed(1)}`;
                }
              });
              return (
                <>
                  <line x1={10} y1={subH / 2} x2={width - padX} y2={subH / 2} stroke="#334155" strokeWidth={0.8} />
                  {visibleCandles.map((_, i) => {
                    const h = indicators.macdHistogram[offset + i];
                    if (h === null || h === undefined) return null;
                    const y = yVal(h);
                    const y0 = subH / 2;
                    return (
                      <rect
                        key={i}
                        x={xForIdx(i) - bodyW / 2}
                        y={Math.min(y, y0)}
                        width={bodyW}
                        height={Math.max(1, Math.abs(y - y0))}
                        fill={h >= 0 ? '#10B981' : '#F43F5E'}
                        fillOpacity={0.55}
                      />
                    );
                  })}
                  <path d={dm} fill="none" stroke="#38BDF8" strokeWidth={1.4} />
                  <path d={ds} fill="none" stroke="#F59E0B" strokeWidth={1.3} />
                </>
              );
            })()}
          </svg>
        </div>
      )}
    </div>
  );
};
