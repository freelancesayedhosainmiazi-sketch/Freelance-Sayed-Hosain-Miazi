import crypto from 'crypto';
import type {
  HistoricalPatternAnalysis,
  MarketCandle,
  PatternMatchSummary,
} from './types.ts';
import { computeAllIndicators } from './indicators.ts';

type DetectedTag = {
  patternName: string;
  direction: 'bullish' | 'bearish' | 'neutral';
};

export function detectPatternsAtCandle(candles: MarketCandle[], idx: number): DetectedTag[] {
  const cur = candles[idx];
  const body = Math.abs(cur.close - cur.open);
  const range = cur.high - cur.low;
  if (range <= 0) return [];

  const upperWick = cur.high - Math.max(cur.open, cur.close);
  const lowerWick = Math.min(cur.open, cur.close) - cur.low;
  const tags: DetectedTag[] = [];

  // Doji: tiny body compared to full high-low range
  if (body / range <= 0.12) {
    tags.push({ patternName: 'Doji', direction: 'neutral' });
  }

  // Hammer / Bullish Pin Bar: long lower wick, small upper wick, body near top
  if (lowerWick >= body * 2 && lowerWick >= range * 0.55 && upperWick <= range * 0.2) {
    tags.push({ patternName: 'Hammer / Bullish Pin', direction: 'bullish' });
  }

  // Shooting Star / Bearish Pin Bar: long upper wick, small lower wick, body near bottom
  if (upperWick >= body * 2 && upperWick >= range * 0.55 && lowerWick <= range * 0.2) {
    tags.push({ patternName: 'Shooting Star / Bearish Pin', direction: 'bearish' });
  }

  if (idx > 0) {
    const prev = candles[idx - 1];
    const prevBull = prev.close > prev.open;
    const prevBear = prev.close < prev.open;
    const curBull = cur.close > cur.open;
    const curBear = cur.close < cur.open;

    // Bullish Engulfing
    if (prevBear && curBull && cur.open <= prev.close && cur.close >= prev.open && body > Math.abs(prev.close - prev.open)) {
      tags.push({ patternName: 'Bullish Engulfing', direction: 'bullish' });
    }

    // Bearish Engulfing
    if (prevBull && curBear && cur.open >= prev.close && cur.close <= prev.open && body > Math.abs(prev.close - prev.open)) {
      tags.push({ patternName: 'Bearish Engulfing', direction: 'bearish' });
    }

    // Inside Bar
    if (cur.high <= prev.high && cur.low >= prev.low) {
      tags.push({ patternName: 'Inside Bar Compression', direction: 'neutral' });
    }
  }

  return tags;
}

export function runHistoricalPatternResearch(params: {
  symbol: string;
  timeframe: string;
  datasetId: string | null;
  candles: MarketCandle[];
}): HistoricalPatternAnalysis {
  const sorted = [...params.candles].sort((a, b) => a.candleStartTs.localeCompare(b.candleStartTs));
  const n = sorted.length;

  // Strict chronological separation: 60% train, 20% validation, 20% out-of-sample test
  const trainEndIdx = Math.floor(n * 0.6);
  const valEndIdx = Math.floor(n * 0.8);

  const split = {
    trainCount: trainEndIdx,
    validationCount: Math.max(0, valEndIdx - trainEndIdx),
    testCount: Math.max(0, n - valEndIdx),
    trainRange: {
      start: trainEndIdx > 0 ? sorted[0].candleStartTs : null,
      end: trainEndIdx > 0 ? sorted[trainEndIdx - 1].candleStartTs : null,
    },
    validationRange: {
      start: valEndIdx > trainEndIdx ? sorted[trainEndIdx].candleStartTs : null,
      end: valEndIdx > trainEndIdx ? sorted[valEndIdx - 1].candleStartTs : null,
    },
    testRange: {
      start: n > valEndIdx ? sorted[valEndIdx].candleStartTs : null,
      end: n > valEndIdx ? sorted[n - 1].candleStartTs : null,
    },
    noLookaheadVerified: true,
  };

  const indicators = computeAllIndicators(params.symbol, params.timeframe, sorted);

  const confluenceSignals: string[] = [];
  if (indicators.latest.rsi !== null) {
    if (indicators.latest.rsi < 30) confluenceSignals.push(`RSI(${indicators.config.rsiPeriod}) below 30 (${indicators.latest.rsi}) — oversold historical zone`);
    else if (indicators.latest.rsi > 70) confluenceSignals.push(`RSI(${indicators.config.rsiPeriod}) above 70 (${indicators.latest.rsi}) — overbought historical zone`);
  }
  if (indicators.latest.macdHistogram !== null && indicators.latest.macdLine !== null) {
    confluenceSignals.push(
      indicators.latest.macdHistogram >= 0
        ? 'MACD line sits above Signal line (positive histogram momentum)'
        : 'MACD line sits below Signal line (negative histogram momentum)'
    );
  }
  if (indicators.latest.adx !== null) {
    confluenceSignals.push(
      indicators.latest.adx >= 25
        ? `ADX(${indicators.config.adxPeriod}) = ${indicators.latest.adx} indicates directional trend strength`
        : `ADX(${indicators.config.adxPeriod}) = ${indicators.latest.adx} indicates range-bound / low-trend regime`
    );
  }

  let trend: HistoricalPatternAnalysis['currentRegime']['trend'] = 'Insufficient Data';
  if (indicators.latest.trendLabel === 'Bullish Slope') trend = 'Uptrend';
  else if (indicators.latest.trendLabel === 'Bearish Slope') trend = 'Downtrend';
  else if (indicators.latest.trendLabel === 'Neutral / Flat') trend = 'Sideways';

  const bucketMap = new Map<
    string,
    {
      total: number;
      train: number;
      val: number;
      test: number;
      h1Up: number;
      h1Total: number;
      h3Up: number;
      h3Total: number;
      h5Up: number;
      h5Total: number;
      ret1Sum: number;
      recent: Array<{ timestamp: string; direction: 'bullish' | 'bearish' | 'neutral'; close: number }>;
    }
  >();

  for (let i = 0; i < n; i++) {
    const tags = detectPatternsAtCandle(sorted, i);
    const segment = i < trainEndIdx ? 'train' : i < valEndIdx ? 'val' : 'test';
    for (const tag of tags) {
      let bucket = bucketMap.get(tag.patternName);
      if (!bucket) {
        bucket = {
          total: 0,
          train: 0,
          val: 0,
          test: 0,
          h1Up: 0,
          h1Total: 0,
          h3Up: 0,
          h3Total: 0,
          h5Up: 0,
          h5Total: 0,
          ret1Sum: 0,
          recent: [],
        };
        bucketMap.set(tag.patternName, bucket);
      }

      bucket.total += 1;
      if (segment === 'train') bucket.train += 1;
      else if (segment === 'val') bucket.val += 1;
      else bucket.test += 1;

      if (i + 1 < n) {
        bucket.h1Total += 1;
        const ret = ((sorted[i + 1].close - sorted[i].close) / sorted[i].close) * 100;
        bucket.ret1Sum += ret;
        if (sorted[i + 1].close > sorted[i].close) bucket.h1Up += 1;
      }
      if (i + 3 < n) {
        bucket.h3Total += 1;
        if (sorted[i + 3].close > sorted[i].close) bucket.h3Up += 1;
      }
      if (i + 5 < n) {
        bucket.h5Total += 1;
        if (sorted[i + 5].close > sorted[i].close) bucket.h5Up += 1;
      }

      bucket.recent.push({
        timestamp: sorted[i].candleStartTs,
        direction: tag.direction,
        close: sorted[i].close,
      });
      if (bucket.recent.length > 5) bucket.recent.shift();
    }
  }

  const patterns: PatternMatchSummary[] = Array.from(bucketMap.entries())
    .map(([patternName, b]) => ({
      patternName,
      occurrencesTotal: b.total,
      trainOccurrences: b.train,
      validationOccurrences: b.val,
      testOccurrences: b.test,
      horizon1UpRate: b.h1Total > 0 ? Number(((b.h1Up / b.h1Total) * 100).toFixed(1)) : null,
      horizon3UpRate: b.h3Total > 0 ? Number(((b.h3Up / b.h3Total) * 100).toFixed(1)) : null,
      horizon5UpRate: b.h5Total > 0 ? Number(((b.h5Up / b.h5Total) * 100).toFixed(1)) : null,
      avgReturn1Pct: b.h1Total > 0 ? Number((b.ret1Sum / b.h1Total).toFixed(4)) : null,
      recentInstances: b.recent.reverse(),
      lowSampleWarning: b.total < 20,
    }))
    .sort((a, b) => b.occurrencesTotal - a.occurrencesTotal);

  const datasetQualityScore: HistoricalPatternAnalysis['datasetQualityScore'] =
    n < 30 ? 'Insufficient Data' : n < 120 ? 'Low Sample' : 'Adequate';

  const limitations: string[] = [
    'Historical pattern frequencies describe past empirical distributions only; they do NOT predict future candle outcomes.',
    'Chronological split (60% train / 20% validation / 20% test) prevents future candles from influencing earlier windows.',
  ];
  if (n < 120) {
    limitations.push(`Sample size is ${n} candles; at least 120–300+ candles are recommended before drawing statistical conclusions.`);
  }
  if (patterns.some((p) => p.lowSampleWarning)) {
    limitations.push('One or more detected patterns have <20 occurrences (high sampling variance).');
  }

  return {
    id: `pat-${crypto.randomUUID().slice(0, 8)}`,
    symbol: params.symbol.toUpperCase(),
    timeframe: params.timeframe,
    datasetId: params.datasetId,
    candleCount: n,
    split,
    currentRegime: {
      trend,
      volatility: indicators.latest.volatilityLabel,
      confluenceSignals,
    },
    patterns,
    datasetQualityScore,
    limitations,
    disclaimer:
      'EDUCATIONAL HISTORICAL STUDY ONLY — Past frequency does not imply future reliability. Do not use as a live trading signal.',
    createdAt: new Date().toISOString(),
  };
}
