import crypto from 'crypto';
import type { BacktestConfig, BacktestExperiment, MarketCandle } from './types.ts';
import { calculateBollingerBands, calculateEma, calculateRsi } from './indicators.ts';
import { detectPatternsAtCandle } from './patterns.ts';

export function runChronologicalBacktest(params: {
  userId: string;
  candles: MarketCandle[];
  config: BacktestConfig;
}): BacktestExperiment {
  const sorted = [...params.candles].sort((a, b) => a.candleStartTs.localeCompare(b.candleStartTs));
  const n = sorted.length;
  const horizon = Math.min(15, Math.max(1, Math.round(params.config.horizonCandles || 1)));
  const trainRatio = Math.min(0.85, Math.max(0.4, Number(params.config.trainRatio) || 0.7));

  if (n < 30) {
    throw new Error(`Backtesting requires at least 30 chronological candles (currently ${n}).`);
  }

  const closes = sorted.map((c) => c.close);
  const rsiLow = params.config.rsiLow ?? 30;
  const rsiHigh = params.config.rsiHigh ?? 70;
  const emaFastPeriod = params.config.emaFast ?? 9;
  const emaSlowPeriod = params.config.emaSlow ?? 21;

  // All indicator values at index i depend STRICTLY on candles[0..i] (zero look-ahead)
  const rsi = calculateRsi(closes, 14);
  const emaF = calculateEma(closes, emaFastPeriod);
  const emaS = calculateEma(closes, emaSlowPeriod);
  const bb = calculateBollingerBands(closes, 20, 2);

  const splitIdx = Math.floor(n * trainRatio);
  const trainSampleSize = splitIdx;
  const testSampleSize = Math.max(0, n - splitIdx - horizon);

  let truePositive = 0;
  let falsePositive = 0;
  let trueNegative = 0;
  let falseNegative = 0;

  let testSignalsTriggered = 0;
  let absErrorSum = 0;
  let sqErrorSum = 0;
  let evalCount = 0;

  let cumulativeEquityPct = 0;
  let peakEquityPct = 0;
  let maxDrawdownPct = 0;
  const equityCurve: Array<{ index: number; timestamp: string; equityPct: number }> = [];

  for (let i = splitIdx; i < n - horizon; i++) {
    let signal: 'UP' | 'DOWN' | null = null;

    switch (params.config.ruleType) {
      case 'rsi_oversold_rebound':
        if (rsi[i] !== null && rsi[i]! <= rsiLow) signal = 'UP';
        else if (rsi[i] !== null && rsi[i]! >= rsiHigh) signal = 'DOWN';
        break;
      case 'rsi_overbought_pullback':
        if (rsi[i] !== null && rsi[i]! >= rsiHigh) signal = 'DOWN';
        break;
      case 'ema_crossover_bullish':
        if (i > 0 && emaF[i] !== null && emaS[i] !== null && emaF[i - 1] !== null && emaS[i - 1] !== null) {
          if (emaF[i - 1]! <= emaS[i - 1]! && emaF[i]! > emaS[i]!) signal = 'UP';
          else if (emaF[i - 1]! >= emaS[i - 1]! && emaF[i]! < emaS[i]!) signal = 'DOWN';
        }
        break;
      case 'bollinger_lower_reversion':
        if (bb.lower[i] !== null && closes[i] <= bb.lower[i]!) signal = 'UP';
        else if (bb.upper[i] !== null && closes[i] >= bb.upper[i]!) signal = 'DOWN';
        break;
      case 'bullish_engulfing_trend': {
        const tags = detectPatternsAtCandle(sorted, i);
        if (tags.some((t) => t.patternName === 'Bullish Engulfing')) signal = 'UP';
        else if (tags.some((t) => t.patternName === 'Bearish Engulfing')) signal = 'DOWN';
        break;
      }
    }

    const futureClose = sorted[i + horizon].close;
    const actualRetPct = ((futureClose - sorted[i].close) / sorted[i].close) * 100;
    const actualUp = futureClose > sorted[i].close;

    if (signal === 'UP') {
      testSignalsTriggered += 1;
      if (actualUp) {
        truePositive += 1;
      } else {
        falsePositive += 1;
      }
      cumulativeEquityPct += actualRetPct;
      absErrorSum += Math.abs(actualRetPct);
      sqErrorSum += actualRetPct * actualRetPct;
      evalCount += 1;
    } else if (signal === 'DOWN') {
      testSignalsTriggered += 1;
      if (!actualUp) {
        trueNegative += 1;
      } else {
        falseNegative += 1;
      }
      cumulativeEquityPct -= actualRetPct;
      absErrorSum += Math.abs(actualRetPct);
      sqErrorSum += actualRetPct * actualRetPct;
      evalCount += 1;
    }

    if (cumulativeEquityPct > peakEquityPct) peakEquityPct = cumulativeEquityPct;
    const dd = peakEquityPct - cumulativeEquityPct;
    if (dd > maxDrawdownPct) maxDrawdownPct = dd;

    if (signal !== null) {
      equityCurve.push({
        index: i,
        timestamp: sorted[i].candleStartTs,
        equityPct: Number(cumulativeEquityPct.toFixed(4)),
      });
    }
  }

  const correct = truePositive + trueNegative;
  const directionalAccuracyPct =
    testSignalsTriggered > 0 ? Number(((correct / testSignalsTriggered) * 100).toFixed(2)) : 0;
  const maePct = evalCount > 0 ? Number((absErrorSum / evalCount).toFixed(4)) : 0;
  const rmsePct = evalCount > 0 ? Number(Math.sqrt(sqErrorSum / evalCount).toFixed(4)) : 0;

  return {
    id: `bt-${crypto.randomUUID().slice(0, 8)}`,
    userId: params.userId,
    symbol: params.config.symbol.toUpperCase(),
    timeframe: params.config.timeframe,
    datasetId: params.config.datasetId ?? null,
    ruleType: params.config.ruleType,
    horizonCandles: horizon,
    trainRatio,
    candleCount: n,
    trainSampleSize,
    testSampleSize,
    testSignalsTriggered,
    directionalAccuracyPct,
    maePct,
    rmsePct,
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(4)),
    virtualCumulativeReturnPct: Number(cumulativeEquityPct.toFixed(4)),
    confusionMatrix: {
      truePositive,
      falsePositive,
      trueNegative,
      falseNegative,
    },
    equityCurve,
    assumptions: [
      `Strict chronological evaluation: First ${Math.round(trainRatio * 100)}% (${trainSampleSize} candles) reserved as prior context; metrics measured strictly on remaining out-of-sample window.`,
      'No slippage, spread, brokerage commission, or fixed-payout binary option decay is modeled in raw return %.',
      'Zero look-ahead bias: Indicators at candle t read strictly candles [0..t].',
    ],
    limitations: [
      testSignalsTriggered < 20
        ? `Only ${testSignalsTriggered} rule trigger(s) in out-of-sample test window — low statistical confidence.`
        : 'Historical rule performance varies heavily across volatility regimes and cannot predict live execution.',
      'External reference OHLC data may differ from Quotex platform bid/ask quotes or OTC feeds.',
    ],
    configJson: params.config,
    createdAt: new Date().toISOString(),
  };
}
