import type { QuotexDatabase } from './db.ts';
import type { QuotexWorkerState } from './types.ts';
import { marketDataRegistry } from './marketDataProviders.ts';
import { auditCandleSynchronization } from './validation.ts';

export class QuotexMonitorWorker {
  private timer: NodeJS.Timeout | null = null;
  private isCycling = false;
  private state: QuotexWorkerState = {
    running: false,
    intervalSeconds: 90,
    lastCycleAt: null,
    nextCycleAt: null,
    cycleCount: 0,
    lastCycleSummary: 'Worker initialized — awaiting first cycle.',
    standaloneSupported: true,
  };

  constructor(private readonly db: QuotexDatabase) {}

  public getState(): QuotexWorkerState {
    return { ...this.state };
  }

  public start(intervalSeconds?: number) {
    if (intervalSeconds && Number.isFinite(intervalSeconds)) {
      this.state.intervalSeconds = Math.min(3600, Math.max(30, Math.round(intervalSeconds)));
    }
    if (this.timer) clearInterval(this.timer);
    this.state.running = true;
    this.state.nextCycleAt = new Date(Date.now() + this.state.intervalSeconds * 1000).toISOString();

    this.timer = setInterval(() => {
      void this.runCycleNow('scheduled');
    }, this.state.intervalSeconds * 1000);

    // Non-blocking startup cycle after 3s so boot remains instant
    setTimeout(() => {
      if (this.state.running) {
        void this.runCycleNow('startup');
      }
    }, 3000);

    this.db.logSystem('info', 'monitor_worker', `Background 5-pair worker started (${this.state.intervalSeconds}s interval).`);
  }

  public stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.state.running = false;
    this.state.nextCycleAt = null;
    this.db.logSystem('info', 'monitor_worker', 'Background 5-pair worker paused.');
  }

  public setIntervalSeconds(seconds: number) {
    const safe = Math.min(3600, Math.max(30, Math.round(seconds)));
    this.state.intervalSeconds = safe;
    if (this.state.running) {
      this.start(safe);
    }
  }

  public async runCycleNow(trigger: 'startup' | 'scheduled' | 'manual' | 'test' = 'manual'): Promise<{
    pairsChecked: number;
    candlesInserted: number;
    errors: number;
    summary: string;
  }> {
    if (this.isCycling) {
      return {
        pairsChecked: 0,
        candlesInserted: 0,
        errors: 0,
        summary: 'Monitoring cycle already in progress.',
      };
    }

    this.isCycling = true;
    const startedAt = new Date().toISOString();
    let pairsChecked = 0;
    let candlesInserted = 0;
    let errors = 0;

    try {
      const pairs = this.db.listMonitoredPairs();
      for (const pair of pairs) {
        if (!pair.enabled) continue;
        pairsChecked += 1;

        // Respect exponential backoff retry window if previous connection failed
        if (trigger === 'scheduled' && pair.nextRetryAt && Date.parse(pair.nextRetryAt) > Date.now()) {
          continue;
        }

        const source = this.db.getSourceById(pair.sourceId);
        if (!source || source.billingTier === 'paid' || !source.enabled) {
          this.db.updateMonitoredPair(pair.slotOrder, {
            connectionStatus: source?.billingTier === 'paid' ? 'Disconnected' : 'Setup Required',
            lastError: source
              ? `Source "${source.name}" is disabled or requires server configuration.`
              : 'Configured source not found.',
          });
          continue;
        }

        const adapter = marketDataRegistry.get(pair.sourceId);
        if (!adapter) {
          // CSV-only source stays idle unless data uploaded; just audit existing candles
          const existing = this.db.getCandlesChronological({
            symbol: pair.symbol,
            timeframe: pair.timeframe,
            limit: 400,
          });
          const audit = auditCandleSynchronization({
            symbol: pair.symbol,
            timeframe: pair.timeframe,
            primaryCandles: existing,
          });
          const latest = existing[existing.length - 1];
          this.db.updateMonitoredPair(pair.slotOrder, {
            connectionStatus: existing.length > 0 ? 'Connected' : 'Idle',
            syncStatus: audit.syncStatus,
            lastCandleTs: latest?.candleStartTs ?? null,
            lastPrice: latest?.close ?? null,
            lastUpdatedAt: startedAt,
            lastError: null,
            qualityWarning: audit.warnings[0] ?? null,
          });
          continue;
        }

        if (!this.db.incrementSourceUsage(source.id)) {
          errors += 1;
          this.db.updateSourceStatus(source.id, {
            status: 'Rate Limited',
            lastCheckedAt: startedAt,
            lastMessage: `Daily free limit (${source.dailyLimit}) reached.`,
          });
          this.db.updateMonitoredPair(pair.slotOrder, {
            connectionStatus: 'Rate Limited',
            lastError: `Daily free cap (${source.dailyLimit}) reached for ${source.name}.`,
          });
          continue;
        }

        const result = await adapter.fetchCandles({
          symbol: pair.symbol,
          timeframe: pair.timeframe,
          outputSize: 60,
        });

        this.db.recordApiUsage({
          userId: 'system-worker',
          providerId: source.id,
          endpoint: 'worker.fetchCandles',
          modelOrFeed: `${pair.symbol} (${result.actualTimeframe})`,
          status: result.ok ? 'success' : result.status.toLowerCase(),
        });

        if (!result.ok) {
          errors += 1;
          const nextAttempts = pair.reconnectAttempts + 1;
          const backoffSeconds = Math.min(900, Math.pow(2, Math.min(6, nextAttempts)) * 15);
          const nextRetryAt = new Date(Date.now() + backoffSeconds * 1000).toISOString();

          this.db.updateSourceStatus(source.id, {
            status: result.status,
            lastCheckedAt: startedAt,
            lastMessage: result.message,
          });
          this.db.updateMonitoredPair(pair.slotOrder, {
            connectionStatus: result.status,
            lastError: result.message,
            reconnectAttempts: nextAttempts,
            nextRetryAt,
            qualityWarning: `Connection interrupted (${result.status}). Automatic reconnect scheduled in ${backoffSeconds}s.`,
          });
          this.db.logSystem('warn', 'monitor_worker', `${pair.symbol} sync warning: ${result.message}`);
          continue;
        }

        const effectiveTf = result.actualTimeframe;
        const { inserted } = this.db.insertCandlesDeduplicated(
          result.candles.map((c) => ({ ...c, datasetId: null }))
        );
        candlesInserted += inserted;

        const stored = this.db.getCandlesChronological({
          symbol: pair.symbol,
          timeframe: effectiveTf,
          limit: 400,
        });
        const audit = auditCandleSynchronization({
          symbol: pair.symbol,
          timeframe: effectiveTf,
          primaryCandles: stored,
        });
        const latest = stored[stored.length - 1];

        this.db.updateSourceStatus(source.id, {
          status: 'Connected',
          lastCheckedAt: startedAt,
          lastMessage: result.message,
        });

        const qualityNote =
          pair.timeframe !== effectiveTf
            ? `Provider serves ${effectiveTf} free reference candles (requested ${pair.timeframe}); ${audit.warnings[0] || result.disclaimer}`
            : audit.warnings[0] ?? result.disclaimer;

        this.db.updateMonitoredPair(pair.slotOrder, {
          timeframe: effectiveTf,
          connectionStatus: 'Connected',
          syncStatus: audit.syncStatus,
          lastCandleTs: latest?.candleStartTs ?? null,
          lastPrice: latest?.close ?? null,
          lastUpdatedAt: startedAt,
          lastError: null,
          reconnectAttempts: 0,
          nextRetryAt: null,
          qualityWarning: qualityNote,
        });

        // Respect rate limits between calls on free APIs (e.g. Twelve Data 8 RPM)
        if (source.providerType === 'twelvedata_free' && pairsChecked < pairs.length) {
          await new Promise((r) => setTimeout(r, 850));
        }
      }

      const summary = `Checked ${pairsChecked} pair(s): +${candlesInserted} new candle(s), ${errors} error(s).`;
      this.state.lastCycleAt = startedAt;
      this.state.cycleCount += 1;
      this.state.lastCycleSummary = summary;
      this.state.nextCycleAt = this.state.running
        ? new Date(Date.now() + this.state.intervalSeconds * 1000).toISOString()
        : null;

      this.db.logSystem('info', 'monitor_worker', `Cycle #${this.state.cycleCount} (${trigger}): ${summary}`);
      return { pairsChecked, candlesInserted, errors, summary };
    } finally {
      this.isCycling = false;
    }
  }
}
