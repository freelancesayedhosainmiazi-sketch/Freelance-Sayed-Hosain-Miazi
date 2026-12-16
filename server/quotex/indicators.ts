import type {
  IndicatorPeriodConfig,
  IndicatorSeriesResult,
  MarketCandle,
  SupportResistanceLevel,
} from './types.ts';
import { DEFAULT_INDICATOR_CONFIG } from './types.ts';

function roundVal(n: number | null, decimals = 6): number | null {
  if (n === null || !Number.isFinite(n)) return null;
  const factor = Math.pow(10, decimals);
  return Math.round(n * factor) / factor;
}

export function calculateSma(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) {
      sum -= values[i - period];
    }
    if (i >= period - 1) {
      out[i] = sum / period;
    }
  }
  return out;
}

export function calculateEma(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;

  let seedSum = 0;
  for (let i = 0; i < period; i++) {
    seedSum += values[i];
  }
  let ema = seedSum / period;
  out[period - 1] = ema;

  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

export function calculateRsi(closes: number[], period = 14): Array<number | null> {
  const out: Array<number | null> = new Array(closes.length).fill(null);
  if (period <= 0 || closes.length <= period) return out;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const delta = closes[i] - closes[i - 1];
    if (delta >= 0) gainSum += delta;
    else lossSum += Math.abs(delta);
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;

  out[period] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < closes.length; i++) {
    const delta = closes[i] - closes[i - 1];
    const gain = delta > 0 ? delta : 0;
    const loss = delta < 0 ? Math.abs(delta) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
  }

  return out;
}

export function calculateMacd(
  closes: number[],
  fast = 12,
  slow = 26,
  signalPeriod = 9
): {
  macdLine: Array<number | null>;
  signalLine: Array<number | null>;
  histogram: Array<number | null>;
} {
  const emaFast = calculateEma(closes, fast);
  const emaSlow = calculateEma(closes, slow);
  const macdLine: Array<number | null> = closes.map((_, i) =>
    emaFast[i] !== null && emaSlow[i] !== null ? emaFast[i]! - emaSlow[i]! : null
  );

  const signalLine: Array<number | null> = new Array(closes.length).fill(null);
  const histogram: Array<number | null> = new Array(closes.length).fill(null);

  const firstValid = macdLine.findIndex((v) => v !== null);
  if (firstValid !== -1) {
    const validMacd = macdLine.slice(firstValid) as number[];
    const signalSub = calculateEma(validMacd, signalPeriod);
    for (let i = 0; i < signalSub.length; i++) {
      const idx = firstValid + i;
      signalLine[idx] = signalSub[i];
      if (macdLine[idx] !== null && signalSub[i] !== null) {
        histogram[idx] = macdLine[idx]! - signalSub[i]!;
      }
    }
  }

  return { macdLine, signalLine, histogram };
}

export function calculateBollingerBands(
  closes: number[],
  period = 20,
  stdDevMult = 2
): {
  upper: Array<number | null>;
  middle: Array<number | null>;
  lower: Array<number | null>;
} {
  const middle = calculateSma(closes, period);
  const upper: Array<number | null> = new Array(closes.length).fill(null);
  const lower: Array<number | null> = new Array(closes.length).fill(null);

  for (let i = period - 1; i < closes.length; i++) {
    const mean = middle[i];
    if (mean === null) continue;
    let sqSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const diff = closes[j] - mean;
      sqSum += diff * diff;
    }
    const std = Math.sqrt(sqSum / period);
    upper[i] = mean + stdDevMult * std;
    lower[i] = mean - stdDevMult * std;
  }

  return { upper, middle, lower };
}

export function calculateAtr(candles: MarketCandle[], period = 14): Array<number | null> {
  const out: Array<number | null> = new Array(candles.length).fill(null);
  if (period <= 0 || candles.length <= period) return out;

  const tr: number[] = new Array(candles.length).fill(0);
  tr[0] = candles[0].high - candles[0].low;
  for (let i = 1; i < candles.length; i++) {
    const h = candles[i].high;
    const l = candles[i].low;
    const prevC = candles[i - 1].close;
    tr[i] = Math.max(h - l, Math.abs(h - prevC), Math.abs(l - prevC));
  }

  let atrSum = 0;
  for (let i = 1; i <= period; i++) atrSum += tr[i];
  let atr = atrSum / period;
  out[period] = atr;

  for (let i = period + 1; i < candles.length; i++) {
    atr = (atr * (period - 1) + tr[i]) / period;
    out[i] = atr;
  }
  return out;
}

export function calculateStochastic(
  candles: MarketCandle[],
  kPeriod = 14,
  dPeriod = 3
): { k: Array<number | null>; d: Array<number | null> } {
  const k: Array<number | null> = new Array(candles.length).fill(null);
  const d: Array<number | null> = new Array(candles.length).fill(null);
  if (candles.length < kPeriod) return { k, d };

  for (let i = kPeriod - 1; i < candles.length; i++) {
    let highestHigh = -Infinity;
    let lowestLow = Infinity;
    for (let j = i - kPeriod + 1; j <= i; j++) {
      if (candles[j].high > highestHigh) highestHigh = candles[j].high;
      if (candles[j].low < lowestLow) lowestLow = candles[j].low;
    }
    const range = highestHigh - lowestLow;
    k[i] = range === 0 ? 50 : ((candles[i].close - lowestLow) / range) * 100;
  }

  for (let i = kPeriod - 1 + dPeriod - 1; i < candles.length; i++) {
    let sum = 0;
    let valid = true;
    for (let j = i - dPeriod + 1; j <= i; j++) {
      if (k[j] === null) {
        valid = false;
        break;
      }
      sum += k[j]!;
    }
    if (valid) d[i] = sum / dPeriod;
  }

  return { k, d };
}

export function calculateAdx(
  candles: MarketCandle[],
  period = 14
): { adx: Array<number | null>; plusDi: Array<number | null>; minusDi: Array<number | null> } {
  const len = candles.length;
  const adx: Array<number | null> = new Array(len).fill(null);
  const plusDi: Array<number | null> = new Array(len).fill(null);
  const minusDi: Array<number | null> = new Array(len).fill(null);

  if (len < period * 2 + 1) return { adx, plusDi, minusDi };

  const tr: number[] = new Array(len).fill(0);
  const plusDm: number[] = new Array(len).fill(0);
  const minusDm: number[] = new Array(len).fill(0);

  for (let i = 1; i < len; i++) {
    const upMove = candles[i].high - candles[i - 1].high;
    const downMove = candles[i - 1].low - candles[i].low;
    plusDm[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    minusDm[i] = downMove > upMove && downMove > 0 ? downMove : 0;
    tr[i] = Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - candles[i - 1].close),
      Math.abs(candles[i].low - candles[i - 1].close)
    );
  }

  let smoothTr = 0;
  let smoothPlusDm = 0;
  let smoothMinusDm = 0;
  for (let i = 1; i <= period; i++) {
    smoothTr += tr[i];
    smoothPlusDm += plusDm[i];
    smoothMinusDm += minusDm[i];
  }

  const dx: Array<number | null> = new Array(len).fill(null);
  for (let i = period; i < len; i++) {
    if (i > period) {
      smoothTr = smoothTr - smoothTr / period + tr[i];
      smoothPlusDm = smoothPlusDm - smoothPlusDm / period + plusDm[i];
      smoothMinusDm = smoothMinusDm - smoothMinusDm / period + minusDm[i];
    }
    const pdi = smoothTr === 0 ? 0 : (100 * smoothPlusDm) / smoothTr;
    const mdi = smoothTr === 0 ? 0 : (100 * smoothMinusDm) / smoothTr;
    plusDi[i] = pdi;
    minusDi[i] = mdi;
    const sum = pdi + mdi;
    dx[i] = sum === 0 ? 0 : (100 * Math.abs(pdi - mdi)) / sum;
  }

  let dxSum = 0;
  for (let i = period; i < period * 2; i++) {
    dxSum += dx[i] ?? 0;
  }
  let adxVal = dxSum / period;
  adx[period * 2 - 1] = adxVal;

  for (let i = period * 2; i < len; i++) {
    adxVal = (adxVal * (period - 1) + (dx[i] ?? 0)) / period;
    adx[i] = adxVal;
  }

  return { adx, plusDi, minusDi };
}

export function calculateSupportResistance(
  candles: MarketCandle[],
  lookback = 40
): { supportLevels: SupportResistanceLevel[]; resistanceLevels: SupportResistanceLevel[] } {
  if (candles.length < 7) {
    return { supportLevels: [], resistanceLevels: [] };
  }

  const windowCandles = candles.slice(-Math.max(15, lookback));
  const lastPrice = windowCandles[windowCandles.length - 1].close;
  const tol = lastPrice * 0.0004; // 4 bps clustering tolerance

  const rawSupports: Array<{ price: number; ts: string }> = [];
  const rawResistances: Array<{ price: number; ts: string }> = [];

  for (let i = 2; i < windowCandles.length - 2; i++) {
    const c = windowCandles[i];
    const isSwingHigh =
      c.high >= windowCandles[i - 1].high &&
      c.high >= windowCandles[i - 2].high &&
      c.high >= windowCandles[i + 1].high &&
      c.high >= windowCandles[i + 2].high;
    const isSwingLow =
      c.low <= windowCandles[i - 1].low &&
      c.low <= windowCandles[i - 2].low &&
      c.low <= windowCandles[i + 1].low &&
      c.low <= windowCandles[i + 2].low;

    if (isSwingHigh) rawResistances.push({ price: c.high, ts: c.candleStartTs });
    if (isSwingLow) rawSupports.push({ price: c.low, ts: c.candleStartTs });
  }

  const cluster = (
    pts: Array<{ price: number; ts: string }>,
    type: 'support' | 'resistance'
  ): SupportResistanceLevel[] => {
    const clusters: Array<{ prices: number[]; lastTs: string }> = [];
    for (const p of pts) {
      const existing = clusters.find((cl) => Math.abs(cl.prices[0] - p.price) <= tol);
      if (existing) {
        existing.prices.push(p.price);
        if (p.ts > existing.lastTs) existing.lastTs = p.ts;
      } else {
        clusters.push({ prices: [p.price], lastTs: p.ts });
      }
    }
    return clusters
      .map((cl) => ({
        type,
        price: Number((cl.prices.reduce((a, b) => a + b, 0) / cl.prices.length).toFixed(5)),
        touches: cl.prices.length,
        lastTouchedTs: cl.lastTs,
      }))
      .sort((a, b) => b.touches - a.touches)
      .slice(0, 3);
  };

  return {
    supportLevels: cluster(rawSupports, 'support'),
    resistanceLevels: cluster(rawResistances, 'resistance'),
  };
}

export function computeAllIndicators(
  symbol: string,
  timeframe: string,
  candles: MarketCandle[],
  partialConfig: Partial<IndicatorPeriodConfig> = {}
): IndicatorSeriesResult {
  const cfg: IndicatorPeriodConfig = { ...DEFAULT_INDICATOR_CONFIG, ...partialConfig };
  const sorted = [...candles].sort((a, b) => a.candleStartTs.localeCompare(b.candleStartTs));
  const closes = sorted.map((c) => c.close);
  const timestamps = sorted.map((c) => c.candleStartTs);
  const n = sorted.length;

  const insufficientDataWarnings: string[] = [];
  if (n <= cfg.rsiPeriod) {
    insufficientDataWarnings.push(`RSI(${cfg.rsiPeriod}) requires at least ${cfg.rsiPeriod + 1} candles (have ${n}).`);
  }
  if (n < cfg.macdSlow + cfg.macdSignal) {
    insufficientDataWarnings.push(
      `MACD(${cfg.macdFast},${cfg.macdSlow},${cfg.macdSignal}) requires ${cfg.macdSlow + cfg.macdSignal} candles (have ${n}).`
    );
  }
  if (n < cfg.bbPeriod) {
    insufficientDataWarnings.push(`Bollinger Bands(${cfg.bbPeriod}) requires ${cfg.bbPeriod} candles (have ${n}).`);
  }
  if (n < cfg.adxPeriod * 2 + 1) {
    insufficientDataWarnings.push(`ADX(${cfg.adxPeriod}) requires ${cfg.adxPeriod * 2 + 1} candles (have ${n}).`);
  }

  const sma = calculateSma(closes, cfg.smaPeriod).map((v) => roundVal(v));
  const emaFast = calculateEma(closes, cfg.emaFast).map((v) => roundVal(v));
  const emaSlow = calculateEma(closes, cfg.emaSlow).map((v) => roundVal(v));
  const rsi = calculateRsi(closes, cfg.rsiPeriod).map((v) => roundVal(v, 2));
  const macd = calculateMacd(closes, cfg.macdFast, cfg.macdSlow, cfg.macdSignal);
  const bb = calculateBollingerBands(closes, cfg.bbPeriod, cfg.bbStdDev);
  const atr = calculateAtr(sorted, cfg.atrPeriod).map((v) => roundVal(v));
  const stoch = calculateStochastic(sorted, cfg.stochK, cfg.stochD);
  const adxRes = calculateAdx(sorted, cfg.adxPeriod);
  const sr = calculateSupportResistance(sorted, cfg.srLookback);

  const lastIdx = n - 1;
  const lastClose = lastIdx >= 0 ? closes[lastIdx] : null;
  const lastEmaF = lastIdx >= 0 ? emaFast[lastIdx] : null;
  const lastEmaS = lastIdx >= 0 ? emaSlow[lastIdx] : null;
  const lastAtr = lastIdx >= 0 ? atr[lastIdx] : null;

  let trendLabel: IndicatorSeriesResult['latest']['trendLabel'] = 'Insufficient Data';
  if (lastEmaF !== null && lastEmaS !== null) {
    const relDiff = (lastEmaF - lastEmaS) / Math.max(1e-9, lastEmaS);
    if (relDiff > 0.00025) trendLabel = 'Bullish Slope';
    else if (relDiff < -0.00025) trendLabel = 'Bearish Slope';
    else trendLabel = 'Neutral / Flat';
  }

  let volatilityLabel: IndicatorSeriesResult['latest']['volatilityLabel'] = 'Insufficient Data';
  if (lastAtr !== null && lastClose !== null) {
    const atrPct = (lastAtr / lastClose) * 100;
    if (atrPct < 0.05) volatilityLabel = 'Low';
    else if (atrPct < 0.18) volatilityLabel = 'Normal';
    else volatilityLabel = 'Elevated';
  }

  return {
    symbol: symbol.toUpperCase(),
    timeframe,
    candleCount: n,
    insufficientDataWarnings,
    config: cfg,
    timestamps,
    sma,
    emaFast,
    emaSlow,
    rsi,
    macdLine: macd.macdLine.map((v) => roundVal(v, 6)),
    macdSignal: macd.signalLine.map((v) => roundVal(v, 6)),
    macdHistogram: macd.histogram.map((v) => roundVal(v, 6)),
    bbUpper: bb.upper.map((v) => roundVal(v)),
    bbMiddle: bb.middle.map((v) => roundVal(v)),
    bbLower: bb.lower.map((v) => roundVal(v)),
    atr,
    stochK: stoch.k.map((v) => roundVal(v, 2)),
    stochD: stoch.d.map((v) => roundVal(v, 2)),
    adx: adxRes.adx.map((v) => roundVal(v, 2)),
    plusDi: adxRes.plusDi.map((v) => roundVal(v, 2)),
    minusDi: adxRes.minusDi.map((v) => roundVal(v, 2)),
    supportLevels: sr.supportLevels,
    resistanceLevels: sr.resistanceLevels,
    latest: {
      timestamp: lastIdx >= 0 ? timestamps[lastIdx] : null,
      close: lastClose !== null ? roundVal(lastClose) : null,
      sma: lastIdx >= 0 ? sma[lastIdx] : null,
      emaFast: lastEmaF,
      emaSlow: lastEmaS,
      rsi: lastIdx >= 0 ? rsi[lastIdx] : null,
      macdLine: lastIdx >= 0 ? roundVal(macd.macdLine[lastIdx], 6) : null,
      macdSignal: lastIdx >= 0 ? roundVal(macd.signalLine[lastIdx], 6) : null,
      macdHistogram: lastIdx >= 0 ? roundVal(macd.histogram[lastIdx], 6) : null,
      bbUpper: lastIdx >= 0 ? roundVal(bb.upper[lastIdx]) : null,
      bbMiddle: lastIdx >= 0 ? roundVal(bb.middle[lastIdx]) : null,
      bbLower: lastIdx >= 0 ? roundVal(bb.lower[lastIdx]) : null,
      atr: lastAtr,
      stochK: lastIdx >= 0 ? roundVal(stoch.k[lastIdx], 2) : null,
      stochD: lastIdx >= 0 ? roundVal(stoch.d[lastIdx], 2) : null,
      adx: lastIdx >= 0 ? roundVal(adxRes.adx[lastIdx], 2) : null,
      trendLabel,
      volatilityLabel,
    },
  };
}
