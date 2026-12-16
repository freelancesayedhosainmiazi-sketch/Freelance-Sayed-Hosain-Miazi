import crypto from 'crypto';
import express from 'express';
import {
  aiRateLimit,
  requireAuth,
  requireRoles,
  type AuthenticatedRequest,
} from '../auth.ts';
import { formatGeminiError } from '../providers/geminiProvider.ts';
import { workspaceStore } from '../store.ts';
import type { AIUsageMode } from '../types.ts';
import type { QuotexDatabase } from './db.ts';
import type { QuotexMonitorWorker } from './worker.ts';
import type {
  BacktestConfig,
  ImageAnalysisRecord,
  IndicatorPeriodConfig,
  ResearchJournalEntry,
  ResearchReportRecord,
} from './types.ts';
import { DEFAULT_INDICATOR_CONFIG } from './types.ts';
import { auditCandleSynchronization, parseOhlcCsv } from './validation.ts';
import { computeAllIndicators } from './indicators.ts';
import { runHistoricalPatternResearch } from './patterns.ts';
import { runChronologicalBacktest } from './backtest.ts';
import { marketDataRegistry } from './marketDataProviders.ts';
import { analyzeQuotexChartScreenshot, askGroundedResearchAssistant } from './aiResearch.ts';
import { historyDb as defaultHistoryDb, type HistoryDatabase } from '../history/db.ts';
import { canAccessConversation } from '../history/routes.ts';

export interface QuotexRouterDeps {
  db: QuotexDatabase;
  worker: QuotexMonitorWorker;
  historyDb?: HistoryDatabase;
  enforceCostProtection: (
    req: AuthenticatedRequest,
    res: express.Response,
    opts: { endpoint: string; modelId: string; serviceId?: string; modality: 'text' | 'image' | 'video' }
  ) => boolean;
}

const ALLOWED_IMAGE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

export function validateChartImageInput(
  dataUrlOrBase64: string,
  declaredMimeType?: string
): { valid: boolean; mimeType?: string; base64Data?: string; dataUrl?: string; error?: string } {
  if (!dataUrlOrBase64 || typeof dataUrlOrBase64 !== 'string') {
    return { valid: false, error: 'Image payload is required.' };
  }

  let mimeType = (declaredMimeType || '').toLowerCase().trim();
  let base64Data = dataUrlOrBase64.trim();

  const dataUrlMatch = base64Data.match(/^data:([^;]+);base64,(.+)$/i);
  if (dataUrlMatch) {
    mimeType = dataUrlMatch[1].toLowerCase().trim();
    base64Data = dataUrlMatch[2].trim();
  }

  if (mimeType === 'image/jpg') mimeType = 'image/jpeg';
  if (!ALLOWED_IMAGE_MIME_TYPES.has(mimeType)) {
    return { valid: false, error: 'Unsupported file type. Upload PNG, JPG, JPEG, or WEBP chart screenshots.' };
  }

  const approxBytes = Math.ceil((base64Data.length * 3) / 4);
  if (approxBytes <= 0 || approxBytes > MAX_IMAGE_BYTES) {
    return { valid: false, error: 'Screenshot exceeds maximum 5 MB file size.' };
  }

  return {
    valid: true,
    mimeType,
    base64Data,
    dataUrl: `data:${mimeType};base64,${base64Data}`,
  };
}

export function createQuotexRouter(deps: QuotexRouterDeps): express.Router {
  const { db, worker, enforceCostProtection } = deps;
  const histDb = deps.historyDb ?? defaultHistoryDb;
  const router = express.Router();

  // Every Quotex Research Lab endpoint requires authenticated OSBD workspace session
  router.use(requireAuth);

  // -------------------------------------------------------------------------
  // 1. OVERVIEW & MONITORED PAIRS
  // -------------------------------------------------------------------------
  router.get('/overview', (req: AuthenticatedRequest, res) => {
    const overview = db.getDashboardOverview(req.user!.id, worker.getState());
    res.json(overview);
  });

  router.get('/pairs', (_req, res) => {
    res.json({ pairs: db.listMonitoredPairs(), worker: worker.getState() });
  });

  router.get('/pairs/:symbol/research', (req: AuthenticatedRequest, res) => {
    const symbol = decodeURIComponent(req.params.symbol).toUpperCase().trim();
    const pairMeta = db.listMonitoredPairs().find((p) => p.symbol === symbol);
    const timeframe = String(req.query.timeframe || pairMeta?.timeframe || '1m');
    const datasetId = req.query.datasetId ? String(req.query.datasetId) : undefined;
    const compareDatasetId = req.query.compareDatasetId ? String(req.query.compareDatasetId) : undefined;
    const limit = Math.min(1000, Math.max(20, Number(req.query.limit || 250)));

    const candles = db.getCandlesChronological({
      symbol,
      timeframe,
      datasetId,
      limit,
    });

    const comparisonCandles = compareDatasetId
      ? db.getCandlesChronological({
          symbol,
          timeframe,
          datasetId: compareDatasetId,
          limit,
        })
      : undefined;

    const indicators = computeAllIndicators(symbol, timeframe, candles, DEFAULT_INDICATOR_CONFIG);
    const syncAudit = auditCandleSynchronization({
      symbol,
      timeframe,
      primaryCandles: candles,
      comparisonCandles,
      sourceAName: datasetId ? db.getDatasetById(datasetId)?.name || 'Primary Dataset' : 'Monitored Feed',
      sourceBName: compareDatasetId ? db.getDatasetById(compareDatasetId)?.name || 'Comparison Feed' : undefined,
    });

    const patternAnalysis = runHistoricalPatternResearch({
      symbol,
      timeframe,
      datasetId: datasetId ?? null,
      candles,
    });

    res.json({
      symbol,
      timeframe,
      pairMeta: pairMeta ?? null,
      candles,
      indicators,
      syncAudit,
      patternAnalysis,
      datasets: db.listDatasets(symbol),
    });
  });

  // -------------------------------------------------------------------------
  // 2. PAGINATED CANDLES & MARKET DATA CENTER (CSV + AUTHORIZED FREE APIS)
  // -------------------------------------------------------------------------
  router.get('/candles', (req, res) => {
    const symbol = req.query.symbol ? String(req.query.symbol).toUpperCase() : undefined;
    const timeframe = req.query.timeframe ? String(req.query.timeframe) : undefined;
    const datasetId = req.query.datasetId ? String(req.query.datasetId) : undefined;
    const limit = Math.min(500, Math.max(1, Number(req.query.limit || 50)));
    const offset = Math.max(0, Number(req.query.offset || 0));
    const order = req.query.order === 'ASC' ? 'ASC' : 'DESC';

    const result = db.queryCandles({ symbol, timeframe, datasetId, limit, offset, order });
    res.json({ ...result, limit, offset });
  });

  router.get('/datasets', (req, res) => {
    const symbol = req.query.symbol ? String(req.query.symbol) : undefined;
    res.json({
      datasets: db.listDatasets(symbol),
      sources: db.listSources(),
    });
  });

  router.post('/datasets/import-csv', (req: AuthenticatedRequest, res) => {
    const body = req.body as {
      name?: string;
      symbol?: string;
      timeframe?: string;
      timezoneOriginal?: string;
      timezoneOffsetMinutes?: number;
      csvText?: string;
    };

    const symbol = (body.symbol || '').toUpperCase().trim();
    const timeframe = (body.timeframe || '1m').trim();
    const csvText = body.csvText || '';

    if (!symbol || !csvText.trim()) {
      res.status(400).json({ error: 'Currency pair symbol and CSV content are required.' });
      return;
    }

    const offsetMins = Number.isFinite(Number(body.timezoneOffsetMinutes))
      ? Number(body.timezoneOffsetMinutes)
      : 0;
    const parsed = parseOhlcCsv(csvText, timeframe, offsetMins);

    if (parsed.validCandles.length === 0) {
      res.status(400).json({
        error: parsed.rejectedRows[0]?.reason || 'No valid OHLC rows found in CSV.',
        rejectedRows: parsed.rejectedRows.slice(0, 20),
      });
      return;
    }

    const importTimestamp = new Date().toISOString();
    const datasetName = (body.name || `${symbol} ${timeframe} CSV Import`).trim();

    // First insert dataset metadata with preliminary counts, then insert deduplicated candles
    const tempDataset = db.createDataset({
      name: datasetName,
      symbol,
      timeframe,
      sourceId: 'src-csv-import',
      timezoneOriginal: body.timezoneOriginal || (offsetMins === 0 ? 'UTC' : `UTC${offsetMins >= 0 ? '+' : ''}${offsetMins / 60}`),
      candleCount: 0,
      insertedCount: 0,
      duplicateCount: parsed.duplicateInFileCount,
      rejectedCount: parsed.rejectedRows.length,
      missingCandlesCount: 0,
      firstCandleTs: parsed.validCandles[0].candleStartTs,
      lastCandleTs: parsed.validCandles[parsed.validCandles.length - 1].candleStartTs,
      qualityStatus: 'Low Sample',
      qualityWarnings: [],
      createdBy: req.user!.id,
    });

    const { inserted, duplicates } = db.insertCandlesDeduplicated(
      parsed.validCandles.map((c) => ({
        datasetId: tempDataset.id,
        symbol,
        timeframe,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume,
        candleStartTs: c.candleStartTs,
        candleCloseTs: c.candleCloseTs,
        sourceId: 'src-csv-import',
        importTimestamp,
      }))
    );

    const datasetCandles = db.getCandlesChronological({
      symbol,
      timeframe,
      datasetId: tempDataset.id,
      limit: 5000,
    });
    const audit = auditCandleSynchronization({
      symbol,
      timeframe,
      primaryCandles: datasetCandles,
    });

    const qualityStatus =
      datasetCandles.length < 30
        ? 'Low Sample'
        : audit.missingIntervalsCount > 0
          ? 'Minor Gaps'
          : 'Healthy';

    db.db
      .prepare(
        `UPDATE datasets
         SET candle_count = ?, inserted_count = ?, duplicate_count = ?,
             missing_candles_count = ?, quality_status = ?, quality_warnings_json = ?
         WHERE id = ?`
      )
      .run(
        datasetCandles.length,
        inserted,
        parsed.duplicateInFileCount + duplicates,
        audit.missingIntervalsCount,
        qualityStatus,
        JSON.stringify(audit.warnings),
        tempDataset.id
      );

    db.logSystem(
      'info',
      'csv_import',
      `Imported ${inserted} candle(s) for ${symbol} (${timeframe}); skipped ${parsed.duplicateInFileCount + duplicates} duplicate(s), rejected ${parsed.rejectedRows.length} invalid row(s).`
    );

    res.status(201).json({
      dataset: db.getDatasetById(tempDataset.id),
      summary: {
        inserted,
        duplicatesSkipped: parsed.duplicateInFileCount + duplicates,
        rejectedCount: parsed.rejectedRows.length,
        rejectedSample: parsed.rejectedRows.slice(0, 15),
        nonAlignedTimestampsCount: parsed.nonAlignedTimestampsCount,
        missingCandlesCount: audit.missingIntervalsCount,
      },
    });
  });

  router.post('/datasets/fetch-provider', async (req: AuthenticatedRequest, res) => {
    const body = req.body as { sourceId?: string; symbol?: string; timeframe?: string; outputSize?: number };
    const sourceId = (body.sourceId || 'src-frankfurter-ecb').trim();
    const symbol = (body.symbol || 'EUR/USD').toUpperCase().trim();
    const timeframe = (body.timeframe || '1m').trim();

    const source = db.getSourceById(sourceId);
    if (!source) {
      res.status(404).json({ error: 'Market data source not found.' });
      return;
    }
    if (source.billingTier === 'paid') {
      res.status(403).json({
        error: 'Blocked by FREE_ONLY protection: paid market feeds cannot be invoked.',
      });
      return;
    }

    const adapter = marketDataRegistry.get(sourceId);
    if (!adapter) {
      res.status(400).json({ error: 'Selected source does not support automated API pull.' });
      return;
    }

    if (!db.incrementSourceUsage(sourceId)) {
      res.status(429).json({
        error: `Daily free-tier cap (${source.dailyLimit}) reached for ${source.name}.`,
      });
      return;
    }

    const result = await adapter.fetchCandles({
      symbol,
      timeframe,
      outputSize: body.outputSize ?? 60,
    });

    db.recordApiUsage({
      userId: req.user!.id,
      providerId: sourceId,
      endpoint: '/datasets/fetch-provider',
      modelOrFeed: `${symbol} (${result.actualTimeframe})`,
      status: result.ok ? 'success' : result.status,
    });

    db.updateSourceStatus(sourceId, {
      status: result.status,
      lastCheckedAt: new Date().toISOString(),
      lastMessage: result.message,
    });

    if (!result.ok) {
      res.status(result.rateLimited ? 429 : 502).json({
        error: result.message,
        status: result.status,
        disclaimer: result.disclaimer,
      });
      return;
    }

    const ds = db.createDataset({
      name: `${symbol} ${result.actualTimeframe} (${source.name})`,
      symbol,
      timeframe: result.actualTimeframe,
      sourceId,
      timezoneOriginal: 'UTC',
      candleCount: 0,
      insertedCount: 0,
      duplicateCount: 0,
      rejectedCount: 0,
      missingCandlesCount: 0,
      firstCandleTs: result.candles[0]?.candleStartTs ?? null,
      lastCandleTs: result.candles[result.candles.length - 1]?.candleStartTs ?? null,
      qualityStatus: 'Healthy',
      qualityWarnings: [result.disclaimer],
      createdBy: req.user!.id,
    });

    const { inserted, duplicates } = db.insertCandlesDeduplicated(
      result.candles.map((c) => ({ ...c, datasetId: ds.id }))
    );

    const stored = db.getCandlesChronological({
      symbol,
      timeframe: result.actualTimeframe,
      datasetId: ds.id,
      limit: 500,
    });
    const audit = auditCandleSynchronization({
      symbol,
      timeframe: result.actualTimeframe,
      primaryCandles: stored,
    });

    db.db
      .prepare(
        `UPDATE datasets
         SET candle_count = ?, inserted_count = ?, duplicate_count = ?,
             missing_candles_count = ?, quality_status = ?, quality_warnings_json = ?
         WHERE id = ?`
      )
      .run(
        stored.length,
        inserted,
        duplicates,
        audit.missingIntervalsCount,
        stored.length < 30 ? 'Low Sample' : 'Healthy',
        JSON.stringify([result.disclaimer, ...audit.warnings]),
        ds.id
      );

    res.status(201).json({
      dataset: db.getDatasetById(ds.id),
      message: result.message,
      inserted,
      duplicates,
      actualTimeframe: result.actualTimeframe,
    });
  });

  router.delete('/datasets/:id', (req: AuthenticatedRequest, res) => {
    const ds = db.getDatasetById(req.params.id);
    if (!ds) {
      res.status(404).json({ error: 'Dataset not found.' });
      return;
    }
    const isAdmin = req.user!.role === 'Super Admin' || req.user!.role === 'Admin';
    if (ds.createdBy !== req.user!.id && !isAdmin) {
      res.status(403).json({ error: 'Only the dataset owner or an Admin can delete this dataset.' });
      return;
    }
    db.deleteDataset(ds.id);
    res.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // 3. TECHNICAL INDICATORS & HISTORICAL PATTERN ENGINE
  // -------------------------------------------------------------------------
  router.post('/indicators/compute', (req: AuthenticatedRequest, res) => {
    const body = req.body as {
      symbol?: string;
      timeframe?: string;
      datasetId?: string;
      config?: Partial<IndicatorPeriodConfig>;
    };
    const symbol = (body.symbol || 'EUR/USD').toUpperCase().trim();
    const timeframe = (body.timeframe || '1m').trim();
    const candles = db.getCandlesChronological({
      symbol,
      timeframe,
      datasetId: body.datasetId,
      limit: 1000,
    });
    const result = computeAllIndicators(symbol, timeframe, candles, body.config || {});
    db.saveIndicatorResult({
      symbol,
      timeframe,
      datasetId: body.datasetId ?? null,
      candleCount: candles.length,
      config: result.config,
      latest: result.latest,
      createdBy: req.user!.id,
    });
    res.json({ indicators: result });
  });

  router.post('/patterns/analyze', (req: AuthenticatedRequest, res) => {
    const body = req.body as { symbol?: string; timeframe?: string; datasetId?: string };
    const symbol = (body.symbol || 'EUR/USD').toUpperCase().trim();
    const timeframe = (body.timeframe || '1m').trim();
    const candles = db.getCandlesChronological({
      symbol,
      timeframe,
      datasetId: body.datasetId,
      limit: 2000,
    });
    const analysis = runHistoricalPatternResearch({
      symbol,
      timeframe,
      datasetId: body.datasetId ?? null,
      candles,
    });
    db.saveHistoricalAnalysis(analysis, req.user!.id);
    res.json({ analysis });
  });

  // -------------------------------------------------------------------------
  // 4. AI RESEARCH ASSISTANT & CHART VISION STUDIO (FREE_ONLY ENFORCED)
  // -------------------------------------------------------------------------
  router.get('/sessions', (_req, res) => {
    res.json({ sessions: db.listResearchSessions(40) });
  });

  router.post('/ai/ask', aiRateLimit, async (req: AuthenticatedRequest, res) => {
    const body = req.body as {
      symbol?: string;
      timeframe?: string;
      datasetId?: string;
      question?: string;
      model?: string;
      conversationId?: string;
    };
    const symbol = (body.symbol || 'EUR/USD').toUpperCase().trim();
    const timeframe = (body.timeframe || '1m').trim();
    const question = (body.question || '').trim();
    const modelId = (body.model || 'gemini-3.5-flash-lite').trim();

    if (!question) {
      res.status(400).json({ error: 'Research question is required.' });
      return;
    }

    if (
      !enforceCostProtection(req, res, {
        endpoint: '/api/quotex/ai/ask',
        modelId,
        serviceId: 'svc-gemini-text',
        modality: 'text',
      })
    ) {
      return;
    }

    let histConv = body.conversationId ? histDb.getConversation(body.conversationId) : null;
    if (histConv && !canAccessConversation(histConv, req.user!)) {
      res.status(403).json({ error: 'Not authorized to access this conversation.' });
      return;
    }

    if (!histConv) {
      histConv = histDb.createConversation({
        userId: req.user!.id,
        userName: req.user!.name,
        firstPromptForTitle: question,
        module: 'quotex_lab',
        status: 'streaming',
        projectName: `${symbol} (${timeframe})`,
        model: modelId,
        metadata: {
          symbol,
          timeframe,
          datasetId: body.datasetId ?? null,
          tab: 'monitor',
        },
      });
    } else {
      histDb.updateConversation(histConv.id, {
        status: 'streaming',
        projectName: `${symbol} (${timeframe})`,
        model: modelId,
      });
    }

    histDb.upsertMessage({
      conversationId: histConv.id,
      role: 'user',
      content: question,
      messageType: 'research',
      model: modelId,
      status: 'completed',
      metadata: { symbol, timeframe, datasetId: body.datasetId ?? null },
    });

    try {
      const candles = db.getCandlesChronological({
        symbol,
        timeframe,
        datasetId: body.datasetId,
        limit: 500,
      });
      const indicators = computeAllIndicators(symbol, timeframe, candles);
      const syncAudit = auditCandleSynchronization({
        symbol,
        timeframe,
        primaryCandles: candles,
      });
      const patterns = runHistoricalPatternResearch({
        symbol,
        timeframe,
        datasetId: body.datasetId ?? null,
        candles,
      });
      const ds = body.datasetId ? db.getDatasetById(body.datasetId) : null;

      const aiRes = await askGroundedResearchAssistant({
        model: modelId,
        aiUsageMode: workspaceStore.state.aiUsageMode as AIUsageMode,
        symbol,
        timeframe,
        datasetName: ds?.name || `${symbol} ${timeframe} Stored Series`,
        dataSourceName: ds?.sourceName || 'Monitored External Reference Feed',
        question,
        indicators,
        syncAudit,
        patternSummary: patterns.patterns,
      });

      const session = db.saveResearchSession({
        userId: req.user!.id,
        userName: req.user!.name,
        sessionType: 'ai_assistant',
        symbol,
        timeframe,
        datasetId: body.datasetId ?? null,
        question,
        responseMarkdown: aiRes.answerMarkdown,
        groundedMetadata: {
          candleCount: candles.length,
          latestTimestamp: indicators.latest.timestamp,
          latestClose: indicators.latest.close,
          rsi: indicators.latest.rsi,
          syncStatus: syncAudit.syncStatus,
        },
        modelUsed: modelId,
      });

      histDb.upsertMessage({
        conversationId: histConv.id,
        role: 'assistant',
        content: aiRes.answerMarkdown,
        messageType: 'research',
        model: modelId,
        status: 'completed',
        metadata: {
          symbol,
          timeframe,
          sessionId: session.id,
          candleCount: candles.length,
        },
      });
      histDb.updateConversation(histConv.id, { status: 'completed' });

      db.recordApiUsage({
        userId: req.user!.id,
        providerId: 'google-gemini',
        endpoint: '/api/quotex/ai/ask',
        modelOrFeed: modelId,
        status: 'success',
        tokensUsed: aiRes.inputTokens + aiRes.outputTokens,
        latencyMs: aiRes.latencyMs,
      });

      workspaceStore.recordUsage({
        userId: req.user!.id,
        userName: req.user!.name,
        category: 'quotex',
        model: modelId,
        inputTokens: aiRes.inputTokens,
        outputTokens: aiRes.outputTokens,
        totalTokens: aiRes.inputTokens + aiRes.outputTokens,
        imagesGenerated: 0,
        videosGenerated: 0,
        estimatedCostUsd: 0,
        latencyMs: aiRes.latencyMs,
      });

      res.json({ session, conversationId: histConv.id });
    } catch (err) {
      const formatted = formatGeminiError(err);
      histDb.upsertMessage({
        conversationId: histConv.id,
        role: 'assistant',
        content: `Research assistant error: ${formatted.message}`,
        messageType: 'error',
        model: modelId,
        status: 'failed',
      });
      histDb.updateConversation(histConv.id, { status: 'failed' });
      db.logSystem('error', 'quotex_ai_assistant', formatted.message);
      res.status(formatted.statusCode).json({ error: formatted.message, conversationId: histConv.id });
    }
  });

  router.get('/images', (_req, res) => {
    res.json({ images: db.listImageAnalyses(30) });
  });

  router.post('/images/analyze', aiRateLimit, async (req: AuthenticatedRequest, res) => {
    const body = req.body as {
      title?: string;
      symbolHint?: string;
      timeframeHint?: string;
      question?: string;
      imageDataUrl?: string;
      mimeType?: string;
      comparisonImageDataUrl?: string;
      comparisonMimeType?: string;
      comparedWithImageId?: string;
      model?: string;
      conversationId?: string;
    };

    const primaryCheck = validateChartImageInput(body.imageDataUrl || '', body.mimeType);
    if (!primaryCheck.valid || !primaryCheck.base64Data || !primaryCheck.mimeType || !primaryCheck.dataUrl) {
      res.status(400).json({ error: primaryCheck.error || 'Invalid primary chart image.' });
      return;
    }

    let compCheck: ReturnType<typeof validateChartImageInput> | null = null;
    if (body.comparisonImageDataUrl) {
      compCheck = validateChartImageInput(body.comparisonImageDataUrl, body.comparisonMimeType);
      if (!compCheck.valid) {
        res.status(400).json({ error: `Comparison image error: ${compCheck.error}` });
        return;
      }
    }

    const modelId = (body.model || 'gemini-4-hydrogen').trim();
    if (
      !enforceCostProtection(req, res, {
        endpoint: '/api/quotex/images/analyze',
        modelId,
        serviceId: 'svc-gemini-vision',
        modality: 'text',
      })
    ) {
      return;
    }

    let histConv = body.conversationId ? histDb.getConversation(body.conversationId) : null;
    if (histConv && !canAccessConversation(histConv, req.user!)) {
      res.status(403).json({ error: 'Not authorized to access this conversation.' });
      return;
    }

    const symHint = (body.symbolHint || 'Unspecified').trim();
    const tfHint = (body.timeframeHint || '1m').trim();
    const qText = (body.question || 'Analyze chart structure and clearly visible indicators.').trim();

    if (!histConv) {
      histConv = histDb.createConversation({
        userId: req.user!.id,
        userName: req.user!.name,
        title: body.title?.trim() || `${symHint} ${tfHint} Chart Vision`,
        firstPromptForTitle: qText,
        module: 'quotex_lab',
        status: 'streaming',
        projectName: `${symHint} (${tfHint})`,
        model: modelId,
        metadata: { symbol: symHint, timeframe: tfHint, tab: 'vision' },
      });
    } else {
      histDb.updateConversation(histConv.id, {
        status: 'streaming',
        projectName: `${symHint} (${tfHint})`,
        model: modelId,
      });
    }

    const userMsgId = `msg-${crypto.randomUUID().slice(0, 8)}`;
    histDb.upsertMessage({
      id: userMsgId,
      conversationId: histConv.id,
      role: 'user',
      content: qText,
      messageType: 'image_analysis',
      model: modelId,
      status: 'completed',
      metadata: { symbol: symHint, timeframe: tfHint },
    });
    const ext = primaryCheck.mimeType.split('/')[1]?.replace(/[^\w]/g, '') || 'png';
    histDb.saveAttachmentBuffer({
      conversationId: histConv.id,
      messageId: userMsgId,
      fileName: `chart-${symHint.replace(/[^\w]/g, '-')}.${ext}`,
      fileType: primaryCheck.mimeType,
      buffer: Buffer.from(primaryCheck.base64Data, 'base64'),
    });

    try {
      const vision = await analyzeQuotexChartScreenshot({
        model: modelId,
        aiUsageMode: workspaceStore.state.aiUsageMode as AIUsageMode,
        symbolHint: symHint,
        timeframeHint: tfHint,
        question: qText,
        imageBase64: primaryCheck.base64Data,
        imageMimeType: primaryCheck.mimeType,
        comparisonImageBase64: compCheck?.base64Data,
        comparisonImageMimeType: compCheck?.mimeType,
      });

      const item: ImageAnalysisRecord = {
        id: `qimg-${crypto.randomUUID().slice(0, 8)}`,
        userId: req.user!.id,
        title: (body.title || `${symHint} Visual Study`).trim(),
        symbolHint: symHint,
        timeframeHint: tfHint,
        question: qText,
        imageMimeType: primaryCheck.mimeType,
        imageDataUrl: primaryCheck.dataUrl,
        comparedWithImageId: body.comparedWithImageId || null,
        visibleElements: vision.visibleElements,
        inferredContext: vision.inferredContext,
        unverifiedOrMissing: vision.unverifiedOrMissing,
        detectedIndicators: vision.detectedIndicators,
        detectedPatterns: vision.detectedPatterns,
        supportResistanceNotes: vision.supportResistanceNotes,
        educationalSummary: vision.educationalSummary,
        limitationsNote: vision.limitationsNote,
        modelUsed: modelId,
        createdAt: new Date().toISOString(),
      };

      db.saveImageAnalysis(item);

      const summaryMd = [
        `### 1. Clearly Visible\n${vision.visibleElements.map((x) => `- ${x}`).join('\n')}`,
        `### 2. Inferred Context\n${vision.inferredContext.map((x) => `- ${x}`).join('\n')}`,
        `### 3. Cannot Be Verified\n${vision.unverifiedOrMissing.map((x) => `- ${x}`).join('\n')}`,
        `### Educational Summary\n${vision.educationalSummary}`,
      ].join('\n\n');

      histDb.upsertMessage({
        conversationId: histConv.id,
        role: 'assistant',
        content: summaryMd,
        messageType: 'image_analysis',
        model: modelId,
        status: 'completed',
        metadata: { analysisId: item.id, symbol: symHint, timeframe: tfHint },
      });
      histDb.updateConversation(histConv.id, {
        status: 'completed',
        metadata: { symbol: symHint, timeframe: tfHint, tab: 'vision', analysisId: item.id },
      });

      db.recordApiUsage({
        userId: req.user!.id,
        providerId: 'google-gemini',
        endpoint: '/api/quotex/images/analyze',
        modelOrFeed: modelId,
        status: 'success',
        tokensUsed: vision.inputTokens + vision.outputTokens,
        latencyMs: vision.latencyMs,
      });
      workspaceStore.recordUsage({
        userId: req.user!.id,
        userName: req.user!.name,
        category: 'quotex',
        model: modelId,
        inputTokens: vision.inputTokens,
        outputTokens: vision.outputTokens,
        totalTokens: vision.inputTokens + vision.outputTokens,
        imagesGenerated: 0,
        videosGenerated: 0,
        estimatedCostUsd: 0,
        latencyMs: vision.latencyMs,
      });

      res.status(201).json({ analysis: item, conversationId: histConv.id });
    } catch (err) {
      const formatted = formatGeminiError(err);
      histDb.upsertMessage({
        conversationId: histConv.id,
        role: 'assistant',
        content: `Chart screenshot analysis failed: ${formatted.message}`,
        messageType: 'error',
        model: modelId,
        status: 'failed',
      });
      histDb.updateConversation(histConv.id, { status: 'failed' });
      db.logSystem('error', 'quotex_image_vision', formatted.message);
      res.status(formatted.statusCode).json({ error: formatted.message, conversationId: histConv.id });
    }
  });

  router.delete('/images/:id', (req: AuthenticatedRequest, res) => {
    const existing = db.listImageAnalyses(100).find((i) => i.id === req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Image analysis record not found.' });
      return;
    }
    const isAdmin = req.user!.role === 'Super Admin' || req.user!.role === 'Admin';
    if (existing.userId !== req.user!.id && !isAdmin) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    db.deleteImageAnalysis(existing.id);
    res.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // 5. HISTORICAL BACKTESTING LABORATORY
  // -------------------------------------------------------------------------
  router.get('/backtests', (_req, res) => {
    res.json({ backtests: db.listBacktests(40) });
  });

  router.post('/backtests', (req: AuthenticatedRequest, res) => {
    const cfg = req.body as Partial<BacktestConfig>;
    const symbol = (cfg.symbol || 'EUR/USD').toUpperCase().trim();
    const timeframe = (cfg.timeframe || '1m').trim();
    const candles = db.getCandlesChronological({
      symbol,
      timeframe,
      datasetId: cfg.datasetId,
      limit: 5000,
    });

    try {
      const experiment = runChronologicalBacktest({
        userId: req.user!.id,
        candles,
        config: {
          datasetId: cfg.datasetId,
          symbol,
          timeframe,
          ruleType: cfg.ruleType || 'rsi_oversold_rebound',
          horizonCandles: Number(cfg.horizonCandles || 1),
          trainRatio: Number(cfg.trainRatio || 0.7),
          rsiLow: cfg.rsiLow ? Number(cfg.rsiLow) : 30,
          rsiHigh: cfg.rsiHigh ? Number(cfg.rsiHigh) : 70,
          emaFast: cfg.emaFast ? Number(cfg.emaFast) : 9,
          emaSlow: cfg.emaSlow ? Number(cfg.emaSlow) : 21,
        },
      });
      db.saveBacktestExperiment(experiment);
      res.status(201).json({ experiment });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Backtest failed.' });
    }
  });

  // -------------------------------------------------------------------------
  // 6. DEMO SIMULATION (STRICTLY VIRTUAL & LABELED DEMO ONLY)
  // -------------------------------------------------------------------------
  router.get('/simulation', (req: AuthenticatedRequest, res) => {
    const account = db.getOrCreateSimulationAccount(req.user!.id);
    const records = db.listSimulationRecords(req.user!.id, 100);
    res.json({ account, records, disclaimer: 'DEMO ONLY — SIMULATED — NOT REAL MONEY' });
  });

  router.post('/simulation/run', (req: AuthenticatedRequest, res) => {
    const body = req.body as {
      symbol?: string;
      timeframe?: string;
      datasetId?: string;
      hypothesisDirection?: 'UP' | 'DOWN';
      virtualStake?: number;
      payoutRate?: number;
      entryIndex?: number;
      horizonCandles?: number;
      notes?: string;
    };

    const symbol = (body.symbol || 'EUR/USD').toUpperCase().trim();
    const timeframe = (body.timeframe || '1m').trim();
    const direction = body.hypothesisDirection === 'DOWN' ? 'DOWN' : 'UP';
    const stake = Math.min(5000, Math.max(1, Number(body.virtualStake || 100)));
    const payoutRate = Math.min(0.95, Math.max(0.5, Number(body.payoutRate || 0.8)));
    const horizon = Math.min(10, Math.max(1, Math.round(Number(body.horizonCandles || 1))));

    const account = db.getOrCreateSimulationAccount(req.user!.id);
    if (stake > account.currentBalance) {
      res.status(400).json({ error: 'Virtual stake exceeds remaining demo balance. Reset demo account to continue.' });
      return;
    }

    const candles = db.getCandlesChronological({
      symbol,
      timeframe,
      datasetId: body.datasetId,
      limit: 2000,
    });

    if (candles.length < horizon + 2) {
      res.status(400).json({
        error: `Need at least ${horizon + 2} historical candles for ${symbol} (${timeframe}) to replay a virtual scenario.`,
      });
      return;
    }

    const maxEntryIdx = candles.length - 1 - horizon;
    const entryIdx =
      body.entryIndex !== undefined && Number.isFinite(Number(body.entryIndex))
        ? Math.min(maxEntryIdx, Math.max(0, Math.round(Number(body.entryIndex))))
        : Math.max(0, maxEntryIdx - Math.floor(Math.random() * Math.min(30, maxEntryIdx + 1)));

    const entryCandle = candles[entryIdx];
    const exitCandle = candles[entryIdx + horizon];

    let outcome: 'WIN' | 'LOSS' | 'TIE' = 'TIE';
    let pnl = 0;
    if (exitCandle.close > entryCandle.close) {
      outcome = direction === 'UP' ? 'WIN' : 'LOSS';
    } else if (exitCandle.close < entryCandle.close) {
      outcome = direction === 'DOWN' ? 'WIN' : 'LOSS';
    }

    if (outcome === 'WIN') pnl = Number((stake * payoutRate).toFixed(2));
    else if (outcome === 'LOSS') pnl = Number((-stake).toFixed(2));

    const balanceAfter = Number((account.currentBalance + pnl).toFixed(2));
    const saved = db.addSimulationRecord({
      userId: req.user!.id,
      accountId: account.id,
      symbol,
      timeframe,
      datasetId: body.datasetId ?? null,
      hypothesisDirection: direction,
      virtualStake: stake,
      payoutRate,
      entryPrice: entryCandle.close,
      exitPrice: exitCandle.close,
      entryTs: entryCandle.candleStartTs,
      exitTs: exitCandle.candleCloseTs,
      pnl,
      balanceAfter,
      outcome,
      notes: (body.notes || 'Historical replay educational simulation').trim(),
    });

    res.status(201).json({
      record: saved.record,
      account: saved.account,
      disclaimer: 'DEMO ONLY — SIMULATED — NOT REAL MONEY',
    });
  });

  router.post('/simulation/reset', (req: AuthenticatedRequest, res) => {
    const startingBalance = Number((req.body as { startingBalance?: number }).startingBalance || 10000);
    const account = db.resetSimulationAccount(req.user!.id, startingBalance);
    res.json({ account, records: [], disclaimer: 'DEMO ONLY — SIMULATED — NOT REAL MONEY' });
  });

  // -------------------------------------------------------------------------
  // 7. RESEARCH JOURNAL & REPORT GENERATOR
  // -------------------------------------------------------------------------
  router.get('/journal', (req, res) => {
    const q = req.query.q ? String(req.query.q) : undefined;
    res.json({ entries: db.listJournalEntries(q) });
  });

  router.post('/journal', (req: AuthenticatedRequest, res) => {
    const body = req.body as {
      title?: string;
      symbol?: string;
      timeframe?: string;
      notes?: string;
      tags?: string[];
      linkedImageId?: string | null;
      linkedBacktestId?: string | null;
      indicatorSnapshot?: Record<string, unknown> | null;
    };
    if (!body.title?.trim() || !body.notes?.trim()) {
      res.status(400).json({ error: 'Journal title and notes are required.' });
      return;
    }
    const entry = db.createJournalEntry({
      userId: req.user!.id,
      authorName: req.user!.name,
      title: body.title.trim(),
      symbol: (body.symbol || 'EUR/USD').toUpperCase().trim(),
      timeframe: (body.timeframe || '1m').trim(),
      notes: body.notes.trim(),
      tags: Array.isArray(body.tags) ? body.tags.map((t) => String(t).trim()).filter(Boolean) : [],
      linkedImageId: body.linkedImageId || null,
      linkedBacktestId: body.linkedBacktestId || null,
      indicatorSnapshot: body.indicatorSnapshot ?? null,
    });
    res.status(201).json({ entry });
  });

  router.patch('/journal/:id', (req: AuthenticatedRequest, res) => {
    const existing = db.getJournalEntry(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Journal entry not found.' });
      return;
    }
    const isAdmin = req.user!.role === 'Super Admin' || req.user!.role === 'Admin';
    if (existing.userId !== req.user!.id && !isAdmin) {
      res.status(403).json({ error: 'You can only edit your own journal entries.' });
      return;
    }
    const updated = db.updateJournalEntry(existing.id, req.body as Partial<ResearchJournalEntry>);
    res.json({ entry: updated });
  });

  router.delete('/journal/:id', (req: AuthenticatedRequest, res) => {
    const existing = db.getJournalEntry(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Journal entry not found.' });
      return;
    }
    const isAdmin = req.user!.role === 'Super Admin' || req.user!.role === 'Admin';
    if (existing.userId !== req.user!.id && !isAdmin) {
      res.status(403).json({ error: 'You can only delete your own journal entries.' });
      return;
    }
    db.deleteJournalEntry(existing.id);
    res.json({ ok: true });
  });

  router.get('/reports', (_req, res) => {
    res.json({ reports: db.listReports(50) });
  });

  router.post('/reports', (req: AuthenticatedRequest, res) => {
    const body = req.body as {
      title?: string;
      symbol?: string;
      timeframe?: string;
      datasetId?: string;
      aiExplanation?: string;
    };
    const symbol = (body.symbol || 'EUR/USD').toUpperCase().trim();
    const timeframe = (body.timeframe || '1m').trim();
    const ds = body.datasetId ? db.getDatasetById(body.datasetId) : null;
    const candles = db.getCandlesChronological({
      symbol,
      timeframe,
      datasetId: body.datasetId,
      limit: 1000,
    });

    const indicators = computeAllIndicators(symbol, timeframe, candles);
    const syncAudit = auditCandleSynchronization({
      symbol,
      timeframe,
      primaryCandles: candles,
    });
    const patterns = runHistoricalPatternResearch({
      symbol,
      timeframe,
      datasetId: body.datasetId ?? null,
      candles,
    });
    const latestBacktest = db.listBacktests(10).find((b) => b.symbol === symbol) ?? null;
    const latestSession =
      db.listResearchSessions(10).find((s) => s.symbol === symbol && s.sessionType === 'ai_assistant') ?? null;

    const sourceName = ds?.sourceName || 'Monitored External Reference Feed';
    const qualityStatus = ds?.qualityStatus || patterns.datasetQualityScore;
    const generatedAt = new Date().toISOString();

    const report: ResearchReportRecord = {
      id: `qrep-${crypto.randomUUID().slice(0, 8)}`,
      userId: req.user!.id,
      title: (body.title || `${symbol} (${timeframe}) Quantitative Research Report`).trim(),
      symbol,
      timeframe,
      dataSourceName: sourceName,
      datasetId: body.datasetId ?? null,
      sampleSize: candles.length,
      dataQualityStatus: qualityStatus,
      reportPayload: {
        generatedAt,
        symbol,
        timeframe,
        dataSourceName: sourceName,
        dataTimestampRange: { first: syncAudit.firstTs, last: syncAudit.lastTs },
        sampleSize: candles.length,
        dataQualityStatus: qualityStatus,
        syncStatus: syncAudit.syncStatus,
        indicatorSnapshot: indicators.latest as Record<string, unknown>,
        patternFindings: patterns.patterns.slice(0, 6).map((p) => ({
          patternName: p.patternName,
          occurrencesTotal: p.occurrencesTotal,
          horizon1UpRate: p.horizon1UpRate,
          horizon3UpRate: p.horizon3UpRate,
          lowSampleWarning: p.lowSampleWarning,
        })),
        backtestSummary: latestBacktest
          ? {
              ruleType: latestBacktest.ruleType,
              testSignalsTriggered: latestBacktest.testSignalsTriggered,
              directionalAccuracyPct: latestBacktest.directionalAccuracyPct,
              maxDrawdownPct: latestBacktest.maxDrawdownPct,
            }
          : null,
        aiExplanation:
          body.aiExplanation?.trim() ||
          latestSession?.responseMarkdown ||
          'No AI commentary attached to this snapshot.',
        uncertaintyAndLimitations: [
          ...patterns.limitations,
          ...syncAudit.warnings,
          'EDUCATIONAL RESEARCH ONLY — Not financial advice, not a live trading signal, and no guarantee of future candle direction.',
        ],
      },
      createdAt: generatedAt,
    };

    db.saveReport(report);
    res.status(201).json({ report });
  });

  router.get('/reports/:id/export', (req, res) => {
    const report = db.getReportById(req.params.id);
    if (!report) {
      res.status(404).json({ error: 'Research report not found.' });
      return;
    }
    const format = String(req.query.format || 'json').toLowerCase();
    const safeSlug = report.symbol.replace('/', '-') + '-' + report.id;

    if (format === 'csv') {
      const p = report.reportPayload;
      const escapeCsv = (val: unknown) => `"${String(val ?? '').replace(/"/g, '""')}"`;
      const rows: string[] = ['section,key,value'];
      rows.push(`metadata,title,${escapeCsv(report.title)}`);
      rows.push(`metadata,symbol,${escapeCsv(p.symbol)}`);
      rows.push(`metadata,timeframe,${escapeCsv(p.timeframe)}`);
      rows.push(`metadata,data_source,${escapeCsv(p.dataSourceName)}`);
      rows.push(`metadata,generated_at_utc,${escapeCsv(p.generatedAt)}`);
      rows.push(`metadata,sample_size,${escapeCsv(p.sampleSize)}`);
      rows.push(`metadata,data_quality,${escapeCsv(p.dataQualityStatus)}`);
      rows.push(`metadata,sync_status,${escapeCsv(p.syncStatus)}`);
      for (const [k, v] of Object.entries(p.indicatorSnapshot)) {
        rows.push(`indicator,${escapeCsv(k)},${escapeCsv(v)}`);
      }
      for (const pat of p.patternFindings) {
        rows.push(
          `pattern,${escapeCsv(pat.patternName)},${escapeCsv(
            `count=${pat.occurrencesTotal}; +1Up%=${pat.horizon1UpRate}; +3Up%=${pat.horizon3UpRate}`
          )}`
        );
      }
      if (p.backtestSummary) {
        for (const [k, v] of Object.entries(p.backtestSummary)) {
          rows.push(`backtest,${escapeCsv(k)},${escapeCsv(v)}`);
        }
      }
      rows.push(`ai_explanation,summary,${escapeCsv(p.aiExplanation)}`);
      rows.push(`disclaimer,uncertainty,${escapeCsv(p.uncertaintyAndLimitations.join(' | '))}`);

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${safeSlug}.csv"`);
      res.send(rows.join('\n'));
      return;
    }

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeSlug}.json"`);
    res.send(JSON.stringify(report, null, 2));
  });

  // -------------------------------------------------------------------------
  // 8. ADMIN CONTROLS & MONITORING (SUPER ADMIN / ADMIN ONLY)
  // -------------------------------------------------------------------------
  router.patch('/admin/pairs', requireRoles(['Super Admin', 'Admin']), (req: AuthenticatedRequest, res) => {
    const body = req.body as {
      pairs?: Array<{ slotOrder: number; symbol: string; timeframe: string; enabled: boolean; sourceId: string }>;
    };
    if (!Array.isArray(body.pairs) || body.pairs.length === 0) {
      res.status(400).json({ error: 'Pairs array is required.' });
      return;
    }
    try {
      for (const item of body.pairs) {
        db.updateMonitoredPair(item.slotOrder, {
          symbol: item.symbol,
          timeframe: item.timeframe,
          enabled: item.enabled,
          sourceId: item.sourceId,
          connectionStatus: 'Idle',
          reconnectAttempts: 0,
          nextRetryAt: null,
        });
      }
      workspaceStore.addAuditLog({
        actorId: req.user!.id,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'QUOTEX_MONITORED_PAIRS_UPDATED',
        target: body.pairs.map((p) => `${p.slotOrder}:${p.symbol}`).join(', '),
        outcome: 'success',
      });
      res.json({ pairs: db.listMonitoredPairs() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update pairs.' });
    }
  });

  router.patch('/admin/sources/:id', requireRoles(['Super Admin', 'Admin']), (req, res) => {
    const src = db.getSourceById(req.params.id);
    if (!src) {
      res.status(404).json({ error: 'Source not found.' });
      return;
    }
    if (src.billingTier === 'paid') {
      res.status(403).json({ error: 'Paid market feeds remain locked disabled in FREE_ONLY mode.' });
      return;
    }
    const body = req.body as { enabled?: boolean; rateLimitPerMinute?: number; dailyLimit?: number };
    db.updateSourceStatus(src.id, body);
    res.json({ sources: db.listSources() });
  });

  router.post('/admin/sources/:id/test', requireRoles(['Super Admin', 'Admin']), async (req, res) => {
    const src = db.getSourceById(req.params.id);
    if (!src) {
      res.status(404).json({ error: 'Source not found.' });
      return;
    }
    if (src.billingTier === 'paid') {
      res.json({ ok: false, message: 'Blocked in FREE_ONLY mode (paid provider).', sources: db.listSources() });
      return;
    }
    const adapter = marketDataRegistry.get(src.id);
    if (!adapter) {
      db.updateSourceStatus(src.id, {
        status: 'Connected',
        lastCheckedAt: new Date().toISOString(),
        lastMessage: 'Built-in historical CSV import engine verified.',
      });
      res.json({ ok: true, message: 'CSV engine ready.', sources: db.listSources() });
      return;
    }

    const result = await adapter.fetchCandles({ symbol: 'EUR/USD', timeframe: adapter.supportsOneMinute ? '1m' : '1d', outputSize: 10 });
    db.updateSourceStatus(src.id, {
      status: result.status,
      lastCheckedAt: new Date().toISOString(),
      lastMessage: result.message,
    });
    res.json({ ok: result.ok, message: result.message, sources: db.listSources() });
  });

  router.post('/admin/worker', requireRoles(['Super Admin', 'Admin']), async (req: AuthenticatedRequest, res) => {
    const body = req.body as { action?: 'start' | 'pause' | 'sync_now' | 'set_interval'; intervalSeconds?: number };
    if (body.action === 'start') {
      worker.start(body.intervalSeconds);
    } else if (body.action === 'pause') {
      worker.stop();
    } else if (body.action === 'set_interval' && body.intervalSeconds) {
      worker.setIntervalSeconds(body.intervalSeconds);
    } else if (body.action === 'sync_now') {
      const cycle = await worker.runCycleNow('manual');
      res.json({ worker: worker.getState(), cycle, pairs: db.listMonitoredPairs() });
      return;
    }
    workspaceStore.addAuditLog({
      actorId: req.user!.id,
      actorName: req.user!.name,
      actorRole: req.user!.role,
      action: 'QUOTEX_WORKER_UPDATED',
      target: body.action || 'status',
      outcome: 'success',
    });
    res.json({ worker: worker.getState(), pairs: db.listMonitoredPairs() });
  });

  router.get('/admin/logs', requireRoles(['Super Admin', 'Admin']), (_req, res) => {
    res.json({
      logs: db.listSystemLogs(120),
      sources: db.listSources(),
      worker: worker.getState(),
    });
  });

  return router;
}
