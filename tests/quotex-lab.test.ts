import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { QuotexDatabase, DEFAULT_FIVE_PAIRS } from '../server/quotex/db.ts';
import {
  auditCandleSynchronization,
  normalizeTimestampToUtcBoundary,
  parseOhlcCsv,
  validateOhlcValues,
} from '../server/quotex/validation.ts';
import {
  calculateAdx,
  calculateAtr,
  calculateBollingerBands,
  calculateEma,
  calculateMacd,
  calculateRsi,
  calculateSma,
  calculateStochastic,
  computeAllIndicators,
} from '../server/quotex/indicators.ts';
import { runHistoricalPatternResearch } from '../server/quotex/patterns.ts';
import { runChronologicalBacktest } from '../server/quotex/backtest.ts';
import { QuotexMonitorWorker } from '../server/quotex/worker.ts';
import { createQuotexRouter, validateChartImageInput } from '../server/quotex/routes.ts';
import { assertModelAllowedForMode, PaidModelBlockedError } from '../server/providers/geminiProvider.ts';
import { signSessionToken } from '../server/auth.ts';
import type { MarketCandle } from '../server/quotex/types.ts';

function makeCandles(count: number, startIso = '2026-12-15T10:00:00Z'): MarketCandle[] {
  const startMs = Date.parse(startIso);
  const out: MarketCandle[] = [];
  let prevClose = 1.08;
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i / 4) * 0.0012 + (i % 7 === 0 ? -0.0009 : 0.0003);
    const open = Number(prevClose.toFixed(5));
    const close = Number((open + wave).toFixed(5));
    const high = Number((Math.max(open, close) + 0.0004).toFixed(5));
    const low = Number((Math.min(open, close) - 0.0004).toFixed(5));
    const s = new Date(startMs + i * 60_000).toISOString();
    const e = new Date(startMs + i * 60_000 + 59_999).toISOString();
    prevClose = close;
    out.push({
      id: `test-${i}`,
      datasetId: 'ds-test',
      symbol: 'EUR/USD',
      timeframe: '1m',
      open,
      high,
      low,
      close,
      volume: 100 + i,
      candleStartTs: s,
      candleCloseTs: e,
      sourceId: 'src-csv-import',
      importTimestamp: startIso,
    });
  }
  return out;
}

test('1. Database initializes with 5 default currency pairs and zero fake stats', () => {
  const db = new QuotexDatabase(':memory:');
  const pairs = db.listMonitoredPairs();
  assert.equal(pairs.length, 5);
  assert.deepEqual(
    pairs.map((p) => p.symbol),
    [...DEFAULT_FIVE_PAIRS]
  );

  const worker = new QuotexMonitorWorker(db);
  const overview = db.getDashboardOverview('user-osbd-admin', worker.getState());
  assert.equal(overview.metrics.totalResearchSessions, 0);
  assert.equal(overview.metrics.availableDatasetsCount, 0);
  assert.equal(overview.metrics.totalCandlesStored, 0);
  assert.equal(overview.metrics.simulationNetPnl, 0);
});

test('2. UTC timestamp alignment, timezone conversion, OHLC validation & CSV duplicate skipping', () => {
  // UTC+6 timestamp normalized cleanly to UTC 1m boundary
  const norm = normalizeTimestampToUtcBoundary('2026-12-15 16:05:23', '1m', 360);
  assert.ok(norm);
  assert.equal(norm.startTs, '2026-12-15T10:05:00.000Z');
  assert.equal(norm.closeTs, '2026-12-15T10:05:59.999Z');
  assert.equal(norm.alignedOriginally, false);

  assert.equal(validateOhlcValues({ open: 1.1, high: 1.05, low: 1.0, close: 1.08 }).valid, false);
  assert.equal(validateOhlcValues({ open: 1.1, high: 1.12, low: 1.09, close: 1.11 }).valid, true);

  const csv = [
    'timestamp,open,high,low,close,volume',
    '2026-12-15T10:00:00Z,1.0800,1.0810,1.0790,1.0805,50',
    '2026-12-15T10:00:30Z,1.0800,1.0810,1.0790,1.0805,50', // same minute duplicate
    '2026-12-15T10:01:00Z,1.0805,1.0700,1.0795,1.0810,60', // invalid High < close
    '2026-12-15T10:02:00Z,1.0805,1.0820,1.0800,1.0815,80',
  ].join('\n');

  const parsed = parseOhlcCsv(csv, '1m', 0);
  assert.equal(parsed.validCandles.length, 2);
  assert.equal(parsed.duplicateInFileCount, 1);
  assert.equal(parsed.rejectedRows.length, 1);

  const db = new QuotexDatabase(':memory:');
  const ds = db.createDataset({
    name: 'Test CSV',
    symbol: 'EUR/USD',
    timeframe: '1m',
    sourceId: 'src-csv-import',
    timezoneOriginal: 'UTC',
    candleCount: 2,
    insertedCount: 2,
    duplicateCount: 0,
    rejectedCount: 1,
    missingCandlesCount: 1,
    firstCandleTs: parsed.validCandles[0].candleStartTs,
    lastCandleTs: parsed.validCandles[1].candleStartTs,
    qualityStatus: 'Minor Gaps',
    qualityWarnings: [],
    createdBy: 'user-osbd-admin',
  });

  const firstInsert = db.insertCandlesDeduplicated(
    parsed.validCandles.map((c) => ({
      ...c,
      datasetId: ds.id,
      symbol: 'EUR/USD',
      timeframe: '1m',
      sourceId: 'src-csv-import',
      importTimestamp: new Date().toISOString(),
    }))
  );
  assert.equal(firstInsert.inserted, 2);

  // Re-inserting identical timestamps prevents duplicates cleanly
  const secondInsert = db.insertCandlesDeduplicated(
    parsed.validCandles.map((c) => ({
      ...c,
      datasetId: ds.id,
      symbol: 'EUR/USD',
      timeframe: '1m',
      sourceId: 'src-csv-import',
      importTimestamp: new Date().toISOString(),
    }))
  );
  assert.equal(secondInsert.inserted, 0);
  assert.equal(secondInsert.duplicates, 2);
});

test('3. Missing candle detection, delayed feed detection, and cross-feed mismatch pause', () => {
  const c = makeCandles(10, '2026-12-15T08:00:00Z');
  // Remove minute index 4 and 5 to simulate missing gap
  const gapped = [...c.slice(0, 4), ...c.slice(6)];

  const audit = auditCandleSynchronization({
    symbol: 'EUR/USD',
    timeframe: '1m',
    primaryCandles: gapped,
    nowMs: Date.parse('2026-12-15T09:00:00Z'),
  });
  assert.equal(audit.missingIntervalsCount, 2);
  assert.ok(audit.delayedFeedWarning);
  assert.equal(audit.syncStatus, 'External Reference Only');

  // Divergent secondary feed triggers mismatch warning & comparative pause
  const divergent = gapped.map((bar) => ({ ...bar, close: bar.close * 1.02 }));
  const compAudit = auditCandleSynchronization({
    symbol: 'EUR/USD',
    timeframe: '1m',
    primaryCandles: gapped,
    comparisonCandles: divergent,
    nowMs: Date.parse('2026-12-15T08:10:00Z'),
  });
  assert.equal(compAudit.syncStatus, 'Mismatch Warning');
  assert.equal(compAudit.comparativeAnalysisPaused, true);
});

test('4. Technical Indicator Engine deterministic math & insufficient-data guards', () => {
  const sma = calculateSma([10, 20, 30, 40, 50], 3);
  assert.deepEqual(sma, [null, null, 20, 30, 40]);

  const ema = calculateEma([10, 12, 14, 16], 3);
  assert.equal(ema[2], 12);
  assert.equal(ema[3], 14);

  const rsiUp = calculateRsi([1, 2, 3, 4, 5, 6, 7], 3);
  assert.equal(rsiUp[6], 100);

  const candles = makeCandles(60);
  const full = computeAllIndicators('EUR/USD', '1m', candles);
  assert.equal(full.insufficientDataWarnings.length, 0);
  assert.ok(full.latest.rsi !== null && full.latest.rsi >= 0 && full.latest.rsi <= 100);
  assert.ok(full.latest.macdLine !== null);
  assert.ok(full.latest.bbUpper !== null && full.latest.bbLower !== null && full.latest.bbUpper > full.latest.bbLower);
  assert.ok(full.latest.atr !== null && full.latest.atr > 0);
  assert.ok(full.latest.stochK !== null);
  assert.ok(full.latest.adx !== null);

  const macd = calculateMacd(candles.map((x) => x.close));
  assert.equal(macd.macdLine.length, 60);
  const bb = calculateBollingerBands(candles.map((x) => x.close));
  assert.equal(bb.upper.length, 60);
  assert.equal(calculateAtr(candles).length, 60);
  assert.equal(calculateStochastic(candles).k.length, 60);
  assert.equal(calculateAdx(candles).adx.length, 60);

  // Insufficient candles warning
  const shortRes = computeAllIndicators('EUR/USD', '1m', candles.slice(0, 8));
  assert.ok(shortRes.insufficientDataWarnings.length >= 3);
  assert.equal(shortRes.latest.rsi, null);
});

test('5. Chronological Historical Pattern Engine & Backtester prevent look-ahead bias', () => {
  const candles = makeCandles(120);
  const pat = runHistoricalPatternResearch({
    symbol: 'EUR/USD',
    timeframe: '1m',
    datasetId: 'ds-test',
    candles,
  });
  assert.equal(pat.split.noLookaheadVerified, true);
  assert.equal(pat.split.trainCount + pat.split.validationCount + pat.split.testCount, 120);
  assert.ok(pat.split.trainRange.end! < pat.split.validationRange.start!);
  assert.ok(pat.split.validationRange.end! < pat.split.testRange.start!);

  assert.throws(() =>
    runChronologicalBacktest({
      userId: 'user-osbd-admin',
      candles: candles.slice(0, 15),
      config: {
        symbol: 'EUR/USD',
        timeframe: '1m',
        ruleType: 'rsi_oversold_rebound',
        horizonCandles: 1,
        trainRatio: 0.7,
      },
    })
  );

  const bt = runChronologicalBacktest({
    userId: 'user-osbd-admin',
    candles,
    config: {
      symbol: 'EUR/USD',
      timeframe: '1m',
      ruleType: 'ema_crossover_bullish',
      horizonCandles: 1,
      trainRatio: 0.7,
    },
  });
  assert.equal(bt.trainSampleSize, 84);
  assert.equal(bt.testSampleSize, 35);
  assert.equal(
    bt.confusionMatrix.truePositive +
      bt.confusionMatrix.falsePositive +
      bt.confusionMatrix.trueNegative +
      bt.confusionMatrix.falseNegative,
    bt.testSignalsTriggered
  );
});

test('6. Chart image validation, FREE_ONLY enforcement, RBAC & API integration', async () => {
  assert.equal(validateChartImageInput('data:image/png;base64,iVBORw0KGgo=').valid, true);
  assert.equal(validateChartImageInput('data:application/x-msdownload;base64,TVqQ').valid, false);
  assert.throws(() => assertModelAllowedForMode('gemini-4-neon', 'FREE_ONLY'), PaidModelBlockedError);

  const db = new QuotexDatabase(':memory:');
  const worker = new QuotexMonitorWorker(db);
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use(
    '/api/quotex',
    createQuotexRouter({
      db,
      worker,
      enforceCostProtection: (_req, _res, opts) => {
        if (opts.modelId === 'gemini-4-neon') {
          _res.status(403).json({ error: 'Blocked by FREE_ONLY' });
          return false;
        }
        return true;
      },
    })
  );

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}/api/quotex`;

  try {
    // 1. Unauthenticated request blocked
    const unauth = await fetch(`${baseUrl}/overview`);
    assert.equal(unauth.status, 401);

    // 2. Team Member can read overview, import CSV, simulate demo, and export report — but cannot edit admin pairs
    const memberToken = signSessionToken('user-osbd-design'); // Team Member role in store
    const adminToken = signSessionToken('user-osbd-admin'); // Super Admin role in store

    const memberAdminAttempt = await fetch(`${baseUrl}/admin/pairs`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${memberToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairs: [] }),
    });
    assert.equal(memberAdminAttempt.status, 403);

    // 3. Import 50 candles via CSV
    const csvRows = makeCandles(50).map(
      (c) => `${c.candleStartTs},${c.open},${c.high},${c.low},${c.close},${c.volume}`
    );
    const csvImportRes = await fetch(`${baseUrl}/datasets/import-csv`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${memberToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Integration Test EUR/USD 1m',
        symbol: 'EUR/USD',
        timeframe: '1m',
        csvText: `timestamp,open,high,low,close,volume\n${csvRows.join('\n')}`,
      }),
    });
    assert.equal(csvImportRes.status, 201);
    const dsBody = (await csvImportRes.json()) as { dataset: { id: string; candleCount: number } };
    assert.equal(dsBody.dataset.candleCount, 50);

    // 4. Paginated candle query works
    const pageRes = await fetch(`${baseUrl}/candles?datasetId=${dsBody.dataset.id}&limit=15&offset=15`, {
      headers: { Authorization: `Bearer ${memberToken}` },
    });
    const pageBody = (await pageRes.json()) as { candles: MarketCandle[]; total: number };
    assert.equal(pageBody.candles.length, 15);
    assert.equal(pageBody.total, 50);

    // 5. Demo simulation persists & calculates net P&L cleanly
    const simRes = await fetch(`${baseUrl}/simulation/run`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${memberToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        symbol: 'EUR/USD',
        timeframe: '1m',
        datasetId: dsBody.dataset.id,
        hypothesisDirection: 'UP',
        virtualStake: 100,
        payoutRate: 0.8,
        entryIndex: 0,
        horizonCandles: 1,
      }),
    });
    assert.equal(simRes.status, 201);
    const simData = (await simRes.json()) as { disclaimer: string; account: { totalRuns: number } };
    assert.ok(simData.disclaimer.includes('DEMO ONLY'));
    assert.equal(simData.account.totalRuns, 1);

    // 6. Paid model blocked on AI Ask
    const paidBlockedRes = await fetch(`${baseUrl}/ai/ask`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        symbol: 'EUR/USD',
        timeframe: '1m',
        question: 'Explain RSI',
        model: 'gemini-4-neon',
      }),
    });
    assert.equal(paidBlockedRes.status, 403);

    // 7. Paid market source blocked
    const paidFeedRes = await fetch(`${baseUrl}/datasets/fetch-provider`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceId: 'src-paid-blocked', symbol: 'EUR/USD' }),
    });
    assert.equal(paidFeedRes.status, 403);

    // 8. Generate report and export CSV & JSON
    const repRes = await fetch(`${baseUrl}/reports`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Test Export Report',
        symbol: 'EUR/USD',
        timeframe: '1m',
        datasetId: dsBody.dataset.id,
      }),
    });
    assert.equal(repRes.status, 201);
    const repBody = (await repRes.json()) as { report: { id: string } };

    const csvExport = await fetch(`${baseUrl}/reports/${repBody.report.id}/export?format=csv`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(csvExport.status, 200);
    const csvTextOut = await csvExport.text();
    assert.ok(csvTextOut.includes('EDUCATIONAL RESEARCH ONLY'));
    assert.ok(csvTextOut.includes('EUR/USD'));
  } finally {
    worker.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
