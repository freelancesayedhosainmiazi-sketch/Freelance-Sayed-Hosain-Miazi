import type { MarketCandle, SyncAuditReport, SyncStatus } from './types.ts';

export function timeframeToMs(timeframe: string): number {
  const tf = timeframe.trim().toLowerCase();
  if (tf === '1m') return 60_000;
  if (tf === '5m') return 5 * 60_000;
  if (tf === '15m') return 15 * 60_000;
  if (tf === '1h') return 60 * 60_000;
  if (tf === '1d') return 24 * 60 * 60_000;
  return 60_000;
}

export function normalizeTimestampToUtcBoundary(
  rawTs: string | number,
  timeframe: string,
  timezoneOffsetMinutes = 0
): { startTs: string; closeTs: string; alignedOriginally: boolean } | null {
  let ms: number;
  if (typeof rawTs === 'number') {
    ms = rawTs < 1e12 ? rawTs * 1000 : rawTs;
  } else {
    const trimmed = rawTs.trim();
    if (!trimmed) return null;
    if (/^\d{10}$/.test(trimmed)) {
      ms = Number(trimmed) * 1000;
    } else if (/^\d{13}$/.test(trimmed)) {
      ms = Number(trimmed);
    } else {
      // If timestamp has explicit Z or +hh:mm/-hh:mm offset, Date.parse respects it;
      // otherwise treat it as naive local in timezoneOffsetMinutes (e.g., +360 for Asia/Dhaka UTC+6)
      const hasExplicitZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed);
      const isoCandidate = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T');
      if (hasExplicitZone) {
        ms = Date.parse(isoCandidate);
      } else {
        const utcParsed = Date.parse(`${isoCandidate}Z`);
        if (Number.isNaN(utcParsed)) return null;
        ms = utcParsed - timezoneOffsetMinutes * 60_000;
      }
    }
  }

  if (!Number.isFinite(ms)) return null;
  const step = timeframeToMs(timeframe);
  const floored = Math.floor(ms / step) * step;
  const alignedOriginally = ms === floored;
  return {
    startTs: new Date(floored).toISOString(),
    closeTs: new Date(floored + step - 1).toISOString(),
    alignedOriginally,
  };
}

export function validateOhlcValues(ohlc: {
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number | null;
}): { valid: boolean; reason?: string } {
  const { open, high, low, close, volume } = ohlc;
  if (![open, high, low, close].every((v) => Number.isFinite(v) && v > 0)) {
    return { valid: false, reason: 'OHLC values must be positive finite numbers.' };
  }
  if (high < Math.max(open, close)) {
    return { valid: false, reason: `High (${high}) is below max(Open, Close).` };
  }
  if (low > Math.min(open, close)) {
    return { valid: false, reason: `Low (${low}) is above min(Open, Close).` };
  }
  if (high < low) {
    return { valid: false, reason: `High (${high}) is lower than Low (${low}).` };
  }
  if (volume !== null && volume !== undefined && (!Number.isFinite(volume) || volume < 0)) {
    return { valid: false, reason: 'Volume cannot be negative or non-numeric.' };
  }
  return { valid: true };
}

export interface ParsedCsvResult {
  validCandles: Array<{
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number | null;
    candleStartTs: string;
    candleCloseTs: string;
  }>;
  rejectedRows: Array<{ line: number; reason: string }>;
  duplicateInFileCount: number;
  nonAlignedTimestampsCount: number;
}

export function parseOhlcCsv(
  csvText: string,
  timeframe: string,
  timezoneOffsetMinutes = 0
): ParsedCsvResult {
  const lines = csvText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    return {
      validCandles: [],
      rejectedRows: [{ line: 1, reason: 'CSV must contain a header row and at least one OHLC data row.' }],
      duplicateInFileCount: 0,
      nonAlignedTimestampsCount: 0,
    };
  }

  const delimiter = lines[0].includes(';') ? ';' : ',';
  const headers = lines[0].split(delimiter).map((h) => h.trim().toLowerCase().replace(/['"]/g, ''));

  const findCol = (candidates: string[]) =>
    headers.findIndex((h) => candidates.some((c) => h === c || h.includes(c)));

  const tsIdx = findCol(['timestamp', 'time', 'date', 'datetime', 'start_ts', 'candle_start']);
  const openIdx = findCol(['open', 'o']);
  const highIdx = findCol(['high', 'h']);
  const lowIdx = findCol(['low', 'l']);
  const closeIdx = findCol(['close', 'c']);
  const volIdx = findCol(['volume', 'vol', 'v']);

  if (tsIdx === -1 || openIdx === -1 || highIdx === -1 || lowIdx === -1 || closeIdx === -1) {
    return {
      validCandles: [],
      rejectedRows: [
        {
          line: 1,
          reason:
            'Missing required columns. CSV header must include timestamp/time/date, open, high, low, close.',
        },
      ],
      duplicateInFileCount: 0,
      nonAlignedTimestampsCount: 0,
    };
  }

  const validCandles: ParsedCsvResult['validCandles'] = [];
  const rejectedRows: Array<{ line: number; reason: string }> = [];
  const seenStarts = new Set<string>();
  let duplicateInFileCount = 0;
  let nonAlignedTimestampsCount = 0;

  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(delimiter).map((c) => c.trim().replace(/['"]/g, ''));
    if (cols.length < 5) {
      rejectedRows.push({ line: i + 1, reason: 'Insufficient columns in row.' });
      continue;
    }

    const norm = normalizeTimestampToUtcBoundary(cols[tsIdx], timeframe, timezoneOffsetMinutes);
    if (!norm) {
      rejectedRows.push({ line: i + 1, reason: `Invalid timestamp "${cols[tsIdx]}".` });
      continue;
    }
    if (!norm.alignedOriginally) {
      nonAlignedTimestampsCount += 1;
    }

    const open = Number(cols[openIdx]);
    const high = Number(cols[highIdx]);
    const low = Number(cols[lowIdx]);
    const close = Number(cols[closeIdx]);
    const volume = volIdx >= 0 && cols[volIdx] !== '' ? Number(cols[volIdx]) : null;

    const check = validateOhlcValues({ open, high, low, close, volume });
    if (!check.valid) {
      rejectedRows.push({ line: i + 1, reason: check.reason || 'Invalid OHLC row.' });
      continue;
    }

    if (seenStarts.has(norm.startTs)) {
      duplicateInFileCount += 1;
      continue;
    }
    seenStarts.add(norm.startTs);

    validCandles.push({
      open,
      high,
      low,
      close,
      volume,
      candleStartTs: norm.startTs,
      candleCloseTs: norm.closeTs,
    });
  }

  validCandles.sort((a, b) => a.candleStartTs.localeCompare(b.candleStartTs));

  return {
    validCandles,
    rejectedRows,
    duplicateInFileCount,
    nonAlignedTimestampsCount,
  };
}

export function auditCandleSynchronization(params: {
  symbol: string;
  timeframe: string;
  primaryCandles: MarketCandle[];
  comparisonCandles?: MarketCandle[];
  sourceAName?: string;
  sourceBName?: string;
  nowMs?: number;
}): SyncAuditReport {
  const { symbol, timeframe, primaryCandles } = params;
  const nowMs = params.nowMs ?? Date.now();
  const stepMs = timeframeToMs(timeframe);
  const warnings: string[] = [];

  if (primaryCandles.length === 0) {
    return {
      symbol,
      timeframe,
      totalCandles: 0,
      firstTs: null,
      lastTs: null,
      latestAgeMinutes: null,
      missingIntervalsCount: 0,
      missingIntervalsSample: [],
      nonAlignedTimestampsCount: 0,
      delayedFeedWarning: 'No candle data stored yet for this pair and timeframe.',
      syncStatus: 'Insufficient Data',
      comparativeAnalysisPaused: true,
      warnings: ['No stored candles found. Comparative synchronization cannot be verified.'],
    };
  }

  const sorted = [...primaryCandles].sort((a, b) => a.candleStartTs.localeCompare(b.candleStartTs));
  let missingIntervalsCount = 0;
  const missingIntervalsSample: Array<{ expectedStartTs: string; gapMinutes: number }> = [];
  let nonAlignedTimestampsCount = 0;

  for (let i = 0; i < sorted.length; i++) {
    const startMs = Date.parse(sorted[i].candleStartTs);
    if (startMs % stepMs !== 0) {
      nonAlignedTimestampsCount += 1;
    }
    if (i > 0) {
      const prevMs = Date.parse(sorted[i - 1].candleStartTs);
      const diff = startMs - prevMs;
      if (diff > stepMs * 1.5) {
        const missed = Math.round(diff / stepMs) - 1;
        // Do not count standard weekend FX market closure (>48h) as intraday feed drop, but still note
        if (timeframe === '1m' && missed <= 180) {
          missingIntervalsCount += missed;
          if (missingIntervalsSample.length < 10) {
            missingIntervalsSample.push({
              expectedStartTs: new Date(prevMs + stepMs).toISOString(),
              gapMinutes: missed,
            });
          }
        } else if (timeframe !== '1d' && missed > 180) {
          missingIntervalsCount += missed;
          if (missingIntervalsSample.length < 10) {
            missingIntervalsSample.push({
              expectedStartTs: new Date(prevMs + stepMs).toISOString(),
              gapMinutes: missed,
            });
          }
        }
      }
    }
  }

  const firstTs = sorted[0].candleStartTs;
  const lastTs = sorted[sorted.length - 1].candleStartTs;
  const latestAgeMinutes = Math.max(0, Math.round((nowMs - Date.parse(lastTs)) / 60_000));

  let delayedFeedWarning: string | null = null;
  if (timeframe === '1m' && latestAgeMinutes > 5) {
    delayedFeedWarning = `Latest 1-minute candle is ${latestAgeMinutes} minutes old — feed is delayed or historical.`;
    warnings.push(delayedFeedWarning);
  }
  if (missingIntervalsCount > 0) {
    warnings.push(`Detected ${missingIntervalsCount} missing candle interval(s) inside sequence.`);
  }
  if (nonAlignedTimestampsCount > 0) {
    warnings.push(`Detected ${nonAlignedTimestampsCount} candle(s) not aligned to UTC ${timeframe} boundary.`);
  }

  let feedComparison: SyncAuditReport['feedComparison'];
  let syncStatus: SyncStatus = 'External Reference Only';
  let comparativeAnalysisPaused = false;

  if (params.comparisonCandles && params.comparisonCandles.length > 0) {
    const mapB = new Map(params.comparisonCandles.map((c) => [c.candleStartTs, c]));
    let overlappingMinutes = 0;
    let absDiffSum = 0;
    let maxAbsDiff = 0;
    let priceMismatchCount = 0;

    for (const cA of sorted) {
      const cB = mapB.get(cA.candleStartTs);
      if (cB) {
        overlappingMinutes += 1;
        const diff = Math.abs(cA.close - cB.close);
        absDiffSum += diff;
        if (diff > maxAbsDiff) maxAbsDiff = diff;
        const relDiff = diff / Math.max(1e-9, cA.close);
        if (relDiff > 0.0015) {
          priceMismatchCount += 1;
        }
      }
    }

    const timestampMismatchCount = Math.max(0, sorted.length - overlappingMinutes);
    const meanAbsPriceDiff = overlappingMinutes > 0 ? absDiffSum / overlappingMinutes : 0;

    feedComparison = {
      sourceAName: params.sourceAName || 'Primary Feed',
      sourceBName: params.sourceBName || 'Comparison Feed',
      overlappingMinutes,
      meanAbsPriceDiff: Number(meanAbsPriceDiff.toFixed(6)),
      maxAbsPriceDiff: Number(maxAbsDiff.toFixed(6)),
      timestampMismatchCount,
      priceMismatchCount,
    };

    if (overlappingMinutes < 5) {
      syncStatus = 'Insufficient Data';
      comparativeAnalysisPaused = true;
      warnings.push(
        `Only ${overlappingMinutes} overlapping UTC timestamp(s) between feeds. Comparative analysis paused until alignment is verified.`
      );
    } else if (priceMismatchCount > overlappingMinutes * 0.1) {
      syncStatus = 'Mismatch Warning';
      comparativeAnalysisPaused = true;
      warnings.push(
        `Price divergence detected across ${priceMismatchCount}/${overlappingMinutes} overlapping candles. Bid/ask or OTC differences may invalidate direct comparison.`
      );
    } else {
      syncStatus = 'Verified Sync';
      comparativeAnalysisPaused = false;
    }
  } else {
    warnings.push(
      'External reference feed has not been cross-verified against a second Quotex-matching dataset. Upload a Quotex chart screenshot or comparative CSV to audit price parity.'
    );
    if (missingIntervalsCount > Math.max(10, sorted.length * 0.2)) {
      syncStatus = 'Paused';
      comparativeAnalysisPaused = true;
      warnings.push('Excessive missing candle gaps (>20%); comparative 1m pattern evaluation paused.');
    }
  }

  return {
    symbol,
    timeframe,
    totalCandles: sorted.length,
    firstTs,
    lastTs,
    latestAgeMinutes,
    missingIntervalsCount,
    missingIntervalsSample,
    nonAlignedTimestampsCount,
    delayedFeedWarning,
    feedComparison,
    syncStatus,
    comparativeAnalysisPaused,
    warnings,
  };
}
