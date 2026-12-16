import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import Database from 'better-sqlite3';
import type {
  BacktestExperiment,
  DatasetRecord,
  HistoricalPatternAnalysis,
  ImageAnalysisRecord,
  MarketCandle,
  MarketDataSource,
  MonitoredPair,
  QuotexDashboardOverview,
  QuotexSystemLog,
  QuotexWorkerState,
  ResearchJournalEntry,
  ResearchReportRecord,
  ResearchSessionRecord,
  SimulationAccount,
  SimulationRecord,
} from './types.ts';

const DEFAULT_DB_DIR = path.resolve(process.cwd(), 'data');
const DEFAULT_DB_PATH = path.resolve(DEFAULT_DB_DIR, 'quotex-research.db');

export const DEFAULT_FIVE_PAIRS = ['EUR/USD', 'GBP/USD', 'USD/JPY', 'AUD/USD', 'USD/CAD'] as const;

export class QuotexDatabase {
  public readonly db: Database.Database;

  constructor(dbPath: string = DEFAULT_DB_PATH) {
    if (dbPath !== ':memory:') {
      const dir = path.dirname(dbPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    }
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.createSchema();
    this.seedDefaults();
  }

  private createSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS market_data_sources (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        provider_type TEXT NOT NULL,
        billing_tier TEXT NOT NULL DEFAULT 'free',
        enabled INTEGER NOT NULL DEFAULT 1,
        requires_api_key INTEGER NOT NULL DEFAULT 0,
        supports_one_minute INTEGER NOT NULL DEFAULT 0,
        is_official_quotex_feed INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'Idle',
        rate_limit_per_minute INTEGER NOT NULL DEFAULT 10,
        daily_limit INTEGER NOT NULL DEFAULT 500,
        used_today INTEGER NOT NULL DEFAULT 0,
        used_today_date TEXT,
        disclaimer TEXT NOT NULL,
        last_checked_at TEXT,
        last_message TEXT
      );

      CREATE TABLE IF NOT EXISTS monitored_pairs (
        id TEXT PRIMARY KEY,
        slot_order INTEGER NOT NULL UNIQUE,
        symbol TEXT NOT NULL UNIQUE,
        timeframe TEXT NOT NULL DEFAULT '1m',
        enabled INTEGER NOT NULL DEFAULT 1,
        source_id TEXT NOT NULL REFERENCES market_data_sources(id),
        connection_status TEXT NOT NULL DEFAULT 'Idle',
        sync_status TEXT NOT NULL DEFAULT 'Insufficient Data',
        last_candle_ts TEXT,
        last_price REAL,
        last_updated_at TEXT,
        last_error TEXT,
        reconnect_attempts INTEGER NOT NULL DEFAULT 0,
        next_retry_at TEXT,
        quality_warning TEXT
      );

      CREATE TABLE IF NOT EXISTS datasets (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        symbol TEXT NOT NULL,
        timeframe TEXT NOT NULL,
        source_id TEXT NOT NULL REFERENCES market_data_sources(id),
        timezone_original TEXT NOT NULL DEFAULT 'UTC',
        candle_count INTEGER NOT NULL DEFAULT 0,
        inserted_count INTEGER NOT NULL DEFAULT 0,
        duplicate_count INTEGER NOT NULL DEFAULT 0,
        rejected_count INTEGER NOT NULL DEFAULT 0,
        missing_candles_count INTEGER NOT NULL DEFAULT 0,
        first_candle_ts TEXT,
        last_candle_ts TEXT,
        quality_status TEXT NOT NULL DEFAULT 'Low Sample',
        quality_warnings_json TEXT NOT NULL DEFAULT '[]',
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS market_candles (
        id TEXT PRIMARY KEY,
        dataset_id TEXT REFERENCES datasets(id) ON DELETE CASCADE,
        symbol TEXT NOT NULL,
        timeframe TEXT NOT NULL,
        open REAL NOT NULL,
        high REAL NOT NULL,
        low REAL NOT NULL,
        close REAL NOT NULL,
        volume REAL,
        candle_start_ts TEXT NOT NULL,
        candle_close_ts TEXT NOT NULL,
        source_id TEXT NOT NULL REFERENCES market_data_sources(id),
        import_timestamp TEXT NOT NULL,
        UNIQUE(symbol, timeframe, candle_start_ts, source_id)
      );

      CREATE INDEX IF NOT EXISTS idx_candles_symbol_tf_ts
        ON market_candles(symbol, timeframe, candle_start_ts DESC);
      CREATE INDEX IF NOT EXISTS idx_candles_dataset
        ON market_candles(dataset_id, candle_start_ts ASC);

      CREATE TABLE IF NOT EXISTS indicator_results (
        id TEXT PRIMARY KEY,
        symbol TEXT NOT NULL,
        timeframe TEXT NOT NULL,
        dataset_id TEXT REFERENCES datasets(id) ON DELETE SET NULL,
        candle_count INTEGER NOT NULL,
        config_json TEXT NOT NULL,
        latest_json TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS historical_analyses (
        id TEXT PRIMARY KEY,
        symbol TEXT NOT NULL,
        timeframe TEXT NOT NULL,
        dataset_id TEXT REFERENCES datasets(id) ON DELETE SET NULL,
        candle_count INTEGER NOT NULL,
        payload_json TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_hist_analyses_created
        ON historical_analyses(created_at DESC);

      CREATE TABLE IF NOT EXISTS backtest_experiments (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        symbol TEXT NOT NULL,
        timeframe TEXT NOT NULL,
        dataset_id TEXT REFERENCES datasets(id) ON DELETE SET NULL,
        rule_type TEXT NOT NULL,
        horizon_candles INTEGER NOT NULL,
        train_ratio REAL NOT NULL,
        candle_count INTEGER NOT NULL,
        train_sample_size INTEGER NOT NULL,
        test_sample_size INTEGER NOT NULL,
        test_signals_triggered INTEGER NOT NULL,
        directional_accuracy_pct REAL NOT NULL,
        mae_pct REAL NOT NULL,
        rmse_pct REAL NOT NULL,
        max_drawdown_pct REAL NOT NULL,
        virtual_cumulative_return_pct REAL NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_backtest_created
        ON backtest_experiments(created_at DESC);

      CREATE TABLE IF NOT EXISTS simulation_accounts (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL UNIQUE,
        starting_balance REAL NOT NULL DEFAULT 10000,
        current_balance REAL NOT NULL DEFAULT 10000,
        total_runs INTEGER NOT NULL DEFAULT 0,
        wins INTEGER NOT NULL DEFAULT 0,
        losses INTEGER NOT NULL DEFAULT 0,
        ties INTEGER NOT NULL DEFAULT 0,
        net_pnl REAL NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS simulation_records (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        account_id TEXT NOT NULL REFERENCES simulation_accounts(id) ON DELETE CASCADE,
        symbol TEXT NOT NULL,
        timeframe TEXT NOT NULL,
        dataset_id TEXT REFERENCES datasets(id) ON DELETE SET NULL,
        hypothesis_direction TEXT NOT NULL,
        virtual_stake REAL NOT NULL,
        payout_rate REAL NOT NULL,
        entry_price REAL NOT NULL,
        exit_price REAL NOT NULL,
        entry_ts TEXT NOT NULL,
        exit_ts TEXT NOT NULL,
        pnl REAL NOT NULL,
        balance_after REAL NOT NULL,
        outcome TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        is_demo_only INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sim_records_user
        ON simulation_records(user_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS image_analyses (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        title TEXT NOT NULL,
        symbol_hint TEXT NOT NULL,
        timeframe_hint TEXT NOT NULL,
        question TEXT NOT NULL,
        image_mime_type TEXT NOT NULL,
        image_data_url TEXT NOT NULL,
        compared_with_image_id TEXT,
        payload_json TEXT NOT NULL,
        model_used TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_img_analyses_created
        ON image_analyses(created_at DESC);

      CREATE TABLE IF NOT EXISTS research_sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        user_name TEXT NOT NULL,
        session_type TEXT NOT NULL,
        symbol TEXT NOT NULL,
        timeframe TEXT NOT NULL,
        dataset_id TEXT REFERENCES datasets(id) ON DELETE SET NULL,
        question TEXT NOT NULL,
        response_markdown TEXT NOT NULL,
        grounded_metadata_json TEXT NOT NULL DEFAULT '{}',
        model_used TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_res_sessions_created
        ON research_sessions(created_at DESC);

      CREATE TABLE IF NOT EXISTS research_journal (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        author_name TEXT NOT NULL,
        title TEXT NOT NULL,
        symbol TEXT NOT NULL,
        timeframe TEXT NOT NULL,
        notes TEXT NOT NULL,
        tags_json TEXT NOT NULL DEFAULT '[]',
        linked_image_id TEXT REFERENCES image_analyses(id) ON DELETE SET NULL,
        linked_backtest_id TEXT REFERENCES backtest_experiments(id) ON DELETE SET NULL,
        indicator_snapshot_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_journal_created
        ON research_journal(updated_at DESC);

      CREATE TABLE IF NOT EXISTS research_reports (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        title TEXT NOT NULL,
        symbol TEXT NOT NULL,
        timeframe TEXT NOT NULL,
        data_source_name TEXT NOT NULL,
        dataset_id TEXT REFERENCES datasets(id) ON DELETE SET NULL,
        sample_size INTEGER NOT NULL,
        data_quality_status TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_reports_created
        ON research_reports(created_at DESC);

      CREATE TABLE IF NOT EXISTS api_usage (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        endpoint TEXT NOT NULL,
        model_or_feed TEXT NOT NULL,
        status TEXT NOT NULL,
        tokens_used INTEGER NOT NULL DEFAULT 0,
        latency_ms INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_qtx_api_usage_created
        ON api_usage(created_at DESC);

      CREATE TABLE IF NOT EXISTS system_logs (
        id TEXT PRIMARY KEY,
        level TEXT NOT NULL,
        component TEXT NOT NULL,
        message TEXT NOT NULL,
        details TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_qtx_logs_created
        ON system_logs(created_at DESC);
    `);
  }

  private hasEnvKey(envName: string): boolean {
    const val = process.env[envName]?.trim();
    return Boolean(val && !val.startsWith('MY_'));
  }

  private seedDefaults() {
    const now = new Date().toISOString();
    const hasTwelveData = this.hasEnvKey('TWELVE_DATA_API_KEY');
    const hasAlphaVantage = this.hasEnvKey('ALPHA_VANTAGE_API_KEY');

    const upsertSource = this.db.prepare(`
      INSERT INTO market_data_sources (
        id, name, provider_type, billing_tier, enabled, requires_api_key,
        supports_one_minute, is_official_quotex_feed, status,
        rate_limit_per_minute, daily_limit, disclaimer, last_checked_at, last_message
      ) VALUES (
        @id, @name, @provider_type, @billing_tier, @enabled, @requires_api_key,
        @supports_one_minute, @is_official_quotex_feed, @status,
        @rate_limit_per_minute, @daily_limit, @disclaimer, @last_checked_at, @last_message
      )
      ON CONFLICT(id) DO UPDATE SET
        supports_one_minute = excluded.supports_one_minute,
        billing_tier = excluded.billing_tier,
        requires_api_key = excluded.requires_api_key
    `);

    const defaultSources = [
      {
        id: 'src-csv-import',
        name: 'CSV / Historical OHLC Import',
        provider_type: 'csv_import',
        billing_tier: 'free',
        enabled: 1,
        requires_api_key: 0,
        supports_one_minute: 1,
        is_official_quotex_feed: 0,
        status: 'Connected',
        rate_limit_per_minute: 120,
        daily_limit: 5000,
        disclaimer:
          'User-imported historical OHLC CSV data normalized to UTC. External dataset — verify timestamps against Quotex chart visually.',
        last_checked_at: now,
        last_message: 'Built-in historical CSV import engine ready.',
      },
      {
        id: 'src-frankfurter-ecb',
        name: 'Frankfurter ECB FX Reference',
        provider_type: 'frankfurter_ecb',
        billing_tier: 'free',
        enabled: 1,
        requires_api_key: 0,
        supports_one_minute: 0,
        is_official_quotex_feed: 0,
        status: 'Connected',
        rate_limit_per_minute: 30,
        daily_limit: 2000,
        disclaimer:
          'Free European Central Bank daily reference rates (api.frankfurter.app). Does NOT provide 1-minute live candles; labeled as External Reference Feed.',
        last_checked_at: null,
        last_message: 'Zero-key daily ECB reference feed available.',
      },
      {
        id: 'src-twelvedata-free',
        name: 'Twelve Data FX (Free Tier)',
        provider_type: 'twelvedata_free',
        billing_tier: 'free',
        enabled: hasTwelveData ? 1 : 0,
        requires_api_key: 1,
        supports_one_minute: 1,
        is_official_quotex_feed: 0,
        status: hasTwelveData ? 'Idle' : 'Setup Required',
        rate_limit_per_minute: 8,
        daily_limit: 800,
        disclaimer:
          'Optional external 1-minute FX reference feed (requires free TWELVE_DATA_API_KEY env var). Free tier limited to 8 req/min, 800/day. External Reference Feed — NOT Quotex OTC/live feed.',
        last_checked_at: null,
        last_message: hasTwelveData
          ? 'TWELVE_DATA_API_KEY configured on server.'
          : 'Optional TWELVE_DATA_API_KEY not configured in server secrets.',
      },
      {
        id: 'src-alphavantage-free',
        name: 'Alpha Vantage FX (Free Tier)',
        provider_type: 'alphavantage_free',
        billing_tier: 'free',
        enabled: hasAlphaVantage ? 1 : 0,
        requires_api_key: 1,
        supports_one_minute: 0,
        is_official_quotex_feed: 0,
        status: hasAlphaVantage ? 'Idle' : 'Setup Required',
        rate_limit_per_minute: 5,
        daily_limit: 25,
        disclaimer:
          'Optional free Alpha Vantage FX daily reference adapter (25 req/day free tier; 1m intraday is paid-only upstream). External Reference Feed.',
        last_checked_at: null,
        last_message: hasAlphaVantage
          ? 'ALPHA_VANTAGE_API_KEY configured on server.'
          : 'Optional ALPHA_VANTAGE_API_KEY not configured in server secrets.',
      },
      {
        id: 'src-paid-blocked',
        name: 'Paid Real-Time Institutional Feed',
        provider_type: 'paid_blocked',
        billing_tier: 'paid',
        enabled: 0,
        requires_api_key: 1,
        supports_one_minute: 1,
        is_official_quotex_feed: 0,
        status: 'Blocked (Paid)',
        rate_limit_per_minute: 0,
        daily_limit: 0,
        disclaimer: 'Paid market data feeds are strictly disabled and blocked under FREE_ONLY mode.',
        last_checked_at: now,
        last_message: 'Blocked by FREE_ONLY cost protection.',
      },
    ];

    const txSources = this.db.transaction(() => {
      for (const s of defaultSources) upsertSource.run(s);
    });
    txSources();

    const pairCount = (
      this.db.prepare('SELECT COUNT(*) as cnt FROM monitored_pairs').get() as { cnt: number }
    ).cnt;

    if (pairCount === 0) {
      const defaultSourceId = hasTwelveData ? 'src-twelvedata-free' : 'src-frankfurter-ecb';
      const insertPair = this.db.prepare(`
        INSERT INTO monitored_pairs (
          id, slot_order, symbol, timeframe, enabled, source_id,
          connection_status, sync_status, quality_warning
        ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)
      `);
      const txPairs = this.db.transaction(() => {
        DEFAULT_FIVE_PAIRS.forEach((symbol, index) => {
          insertPair.run(
            `pair-${index + 1}`,
            index + 1,
            symbol,
            hasTwelveData ? '1m' : '1d',
            defaultSourceId,
            'Idle',
            'Insufficient Data',
            hasTwelveData
              ? 'External Reference Feed (Twelve Data) — not validated against Quotex OTC prices.'
              : 'Using Frankfurter ECB Daily FX Reference (zero-key free tier). Import 1m CSV or configure free TWELVE_DATA_API_KEY for 1-minute candles.'
          );
        });
      });
      txPairs();
    }
  }

  public logSystem(level: 'info' | 'warn' | 'error', component: string, message: string, details?: string) {
    this.db
      .prepare(
        `INSERT INTO system_logs (id, level, component, message, details, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(`qlog-${crypto.randomUUID().slice(0, 8)}`, level, component, message, details ?? null, new Date().toISOString());
  }

  public recordApiUsage(entry: {
    userId: string;
    providerId: string;
    endpoint: string;
    modelOrFeed: string;
    status: string;
    tokensUsed?: number;
    latencyMs?: number;
  }) {
    this.db
      .prepare(
        `INSERT INTO api_usage (id, user_id, provider_id, endpoint, model_or_feed, status, tokens_used, latency_ms, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        `qusg-${crypto.randomUUID().slice(0, 8)}`,
        entry.userId,
        entry.providerId,
        entry.endpoint,
        entry.modelOrFeed,
        entry.status,
        entry.tokensUsed ?? 0,
        entry.latencyMs ?? 0,
        new Date().toISOString()
      );
  }

  public listSources(): MarketDataSource[] {
    const today = new Date().toISOString().slice(0, 10);
    const rows = this.db.prepare('SELECT * FROM market_data_sources ORDER BY billing_tier ASC, id ASC').all() as Array<Record<string, unknown>>;
    return rows.map((r) => {
      const providerType = String(r.provider_type) as MarketDataSource['providerType'];
      let apiKeyConfigured = true;
      if (providerType === 'twelvedata_free') apiKeyConfigured = this.hasEnvKey('TWELVE_DATA_API_KEY');
      if (providerType === 'alphavantage_free') apiKeyConfigured = this.hasEnvKey('ALPHA_VANTAGE_API_KEY');
      if (providerType === 'paid_blocked') apiKeyConfigured = false;
      const usedToday = r.used_today_date === today ? Number(r.used_today || 0) : 0;
      return {
        id: String(r.id),
        name: String(r.name),
        providerType,
        billingTier: (r.billing_tier === 'paid' ? 'paid' : 'free') as 'free' | 'paid',
        enabled: Boolean(r.enabled),
        requiresApiKey: Boolean(r.requires_api_key),
        apiKeyConfigured,
        supportsOneMinute: Boolean(r.supports_one_minute),
        isOfficialQuotexFeed: Boolean(r.is_official_quotex_feed),
        status: String(r.status) as MarketDataSource['status'],
        rateLimitPerMinute: Number(r.rate_limit_per_minute || 0),
        dailyLimit: Number(r.daily_limit || 0),
        usedToday,
        disclaimer: String(r.disclaimer),
        lastCheckedAt: r.last_checked_at ? String(r.last_checked_at) : null,
        lastMessage: r.last_message ? String(r.last_message) : null,
      };
    });
  }

  public getSourceById(sourceId: string): MarketDataSource | null {
    return this.listSources().find((s) => s.id === sourceId) ?? null;
  }

  public incrementSourceUsage(sourceId: string): boolean {
    const today = new Date().toISOString().slice(0, 10);
    const src = this.getSourceById(sourceId);
    if (!src) return false;
    if (src.dailyLimit > 0 && src.usedToday >= src.dailyLimit) {
      return false;
    }
    this.db
      .prepare(
        `UPDATE market_data_sources
         SET used_today = CASE WHEN used_today_date = ? THEN used_today + 1 ELSE 1 END,
             used_today_date = ?
         WHERE id = ?`
      )
      .run(today, today, sourceId);
    return true;
  }

  public updateSourceStatus(
    sourceId: string,
    updates: {
      enabled?: boolean;
      status?: string;
      lastMessage?: string;
      lastCheckedAt?: string;
      rateLimitPerMinute?: number;
      dailyLimit?: number;
    }
  ) {
    const src = this.getSourceById(sourceId);
    if (!src) return;
    if (src.billingTier === 'paid') {
      // Paid sources remain strictly disabled in FREE_ONLY mode
      this.db
        .prepare(`UPDATE market_data_sources SET enabled = 0, status = 'Blocked (Paid)' WHERE id = ?`)
        .run(sourceId);
      return;
    }
    this.db
      .prepare(
        `UPDATE market_data_sources
         SET enabled = COALESCE(@enabled, enabled),
             status = COALESCE(@status, status),
             last_message = COALESCE(@last_message, last_message),
             last_checked_at = COALESCE(@last_checked_at, last_checked_at),
             rate_limit_per_minute = COALESCE(@rate_limit_per_minute, rate_limit_per_minute),
             daily_limit = COALESCE(@daily_limit, daily_limit)
         WHERE id = @id`
      )
      .run({
        id: sourceId,
        enabled: updates.enabled === undefined ? null : updates.enabled ? 1 : 0,
        status: updates.status ?? null,
        last_message: updates.lastMessage ?? null,
        last_checked_at: updates.lastCheckedAt ?? null,
        rate_limit_per_minute: updates.rateLimitPerMinute ?? null,
        daily_limit: updates.dailyLimit ?? null,
      });
  }

  public listMonitoredPairs(): MonitoredPair[] {
    const rows = this.db
      .prepare(
        `SELECT p.*,
          (SELECT COUNT(*) FROM market_candles c WHERE c.symbol = p.symbol AND c.timeframe = p.timeframe) as candle_count
         FROM monitored_pairs p
         ORDER BY p.slot_order ASC`
      )
      .all() as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      slotOrder: Number(r.slot_order),
      symbol: String(r.symbol),
      timeframe: String(r.timeframe),
      enabled: Boolean(r.enabled),
      sourceId: String(r.source_id),
      connectionStatus: String(r.connection_status) as MonitoredPair['connectionStatus'],
      syncStatus: String(r.sync_status) as MonitoredPair['syncStatus'],
      lastCandleTs: r.last_candle_ts ? String(r.last_candle_ts) : null,
      lastPrice: r.last_price !== null && r.last_price !== undefined ? Number(r.last_price) : null,
      lastUpdatedAt: r.last_updated_at ? String(r.last_updated_at) : null,
      lastError: r.last_error ? String(r.last_error) : null,
      reconnectAttempts: Number(r.reconnect_attempts || 0),
      nextRetryAt: r.next_retry_at ? String(r.next_retry_at) : null,
      candleCount: Number(r.candle_count || 0),
      qualityWarning: r.quality_warning ? String(r.quality_warning) : null,
    }));
  }

  public updateMonitoredPair(
    slotOrder: number,
    updates: Partial<{
      symbol: string;
      timeframe: string;
      enabled: boolean;
      sourceId: string;
      connectionStatus: MonitoredPair['connectionStatus'];
      syncStatus: MonitoredPair['syncStatus'];
      lastCandleTs: string | null;
      lastPrice: number | null;
      lastUpdatedAt: string | null;
      lastError: string | null;
      reconnectAttempts: number;
      nextRetryAt: string | null;
      qualityWarning: string | null;
    }>
  ) {
    const current = this.db.prepare('SELECT * FROM monitored_pairs WHERE slot_order = ?').get(slotOrder) as
      | Record<string, unknown>
      | undefined;
    if (!current) return;

    const nextSourceId = updates.sourceId ?? String(current.source_id);
    const src = this.getSourceById(nextSourceId);
    if (!src || src.billingTier === 'paid') {
      throw new Error('Cannot assign paid or unknown data source in FREE_ONLY mode.');
    }

    this.db
      .prepare(
        `UPDATE monitored_pairs
         SET symbol = ?,
             timeframe = ?,
             enabled = ?,
             source_id = ?,
             connection_status = ?,
             sync_status = ?,
             last_candle_ts = ?,
             last_price = ?,
             last_updated_at = ?,
             last_error = ?,
             reconnect_attempts = ?,
             next_retry_at = ?,
             quality_warning = ?
         WHERE slot_order = ?`
      )
      .run(
        updates.symbol ? updates.symbol.toUpperCase().trim() : String(current.symbol),
        updates.timeframe ?? String(current.timeframe),
        updates.enabled === undefined ? Number(current.enabled) : updates.enabled ? 1 : 0,
        nextSourceId,
        updates.connectionStatus ?? String(current.connection_status),
        updates.syncStatus ?? String(current.sync_status),
        updates.lastCandleTs !== undefined ? updates.lastCandleTs : current.last_candle_ts,
        updates.lastPrice !== undefined ? updates.lastPrice : current.last_price,
        updates.lastUpdatedAt !== undefined ? updates.lastUpdatedAt : current.last_updated_at,
        updates.lastError !== undefined ? updates.lastError : current.last_error,
        updates.reconnectAttempts !== undefined
          ? updates.reconnectAttempts
          : Number(current.reconnect_attempts || 0),
        updates.nextRetryAt !== undefined ? updates.nextRetryAt : current.next_retry_at,
        updates.qualityWarning !== undefined ? updates.qualityWarning : current.quality_warning,
        slotOrder
      );
  }

  public createDataset(record: Omit<DatasetRecord, 'id' | 'createdAt' | 'sourceName'>): DatasetRecord {
    const id = `ds-${crypto.randomUUID().slice(0, 8)}`;
    const createdAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO datasets (
          id, name, symbol, timeframe, source_id, timezone_original,
          candle_count, inserted_count, duplicate_count, rejected_count,
          missing_candles_count, first_candle_ts, last_candle_ts,
          quality_status, quality_warnings_json, created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        record.name,
        record.symbol.toUpperCase(),
        record.timeframe,
        record.sourceId,
        record.timezoneOriginal,
        record.candleCount,
        record.insertedCount,
        record.duplicateCount,
        record.rejectedCount,
        record.missingCandlesCount,
        record.firstCandleTs,
        record.lastCandleTs,
        record.qualityStatus,
        JSON.stringify(record.qualityWarnings),
        record.createdBy,
        createdAt
      );
    const src = this.getSourceById(record.sourceId);
    return {
      ...record,
      id,
      sourceName: src?.name ?? record.sourceId,
      createdAt,
    };
  }

  public insertCandlesDeduplicated(
    candles: Array<Omit<MarketCandle, 'id'>>
  ): { inserted: number; duplicates: number } {
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO market_candles (
        id, dataset_id, symbol, timeframe, open, high, low, close, volume,
        candle_start_ts, candle_close_ts, source_id, import_timestamp
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    let inserted = 0;
    let duplicates = 0;

    const tx = this.db.transaction(() => {
      for (const c of candles) {
        const res = stmt.run(
          `cnd-${crypto.randomUUID().slice(0, 10)}`,
          c.datasetId ?? null,
          c.symbol.toUpperCase(),
          c.timeframe,
          c.open,
          c.high,
          c.low,
          c.close,
          c.volume ?? null,
          c.candleStartTs,
          c.candleCloseTs,
          c.sourceId,
          c.importTimestamp
        );
        if (res.changes > 0) inserted += 1;
        else duplicates += 1;
      }
    });
    tx();
    return { inserted, duplicates };
  }

  public listDatasets(symbol?: string): DatasetRecord[] {
    const rows = symbol
      ? (this.db
          .prepare(
            `SELECT d.*, s.name as source_name
             FROM datasets d
             LEFT JOIN market_data_sources s ON s.id = d.source_id
             WHERE d.symbol = ?
             ORDER BY d.created_at DESC`
          )
          .all(symbol.toUpperCase()) as Array<Record<string, unknown>>)
      : (this.db
          .prepare(
            `SELECT d.*, s.name as source_name
             FROM datasets d
             LEFT JOIN market_data_sources s ON s.id = d.source_id
             ORDER BY d.created_at DESC`
          )
          .all() as Array<Record<string, unknown>>);

    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      symbol: String(r.symbol),
      timeframe: String(r.timeframe),
      sourceId: String(r.source_id),
      sourceName: r.source_name ? String(r.source_name) : String(r.source_id),
      timezoneOriginal: String(r.timezone_original),
      candleCount: Number(r.candle_count || 0),
      insertedCount: Number(r.inserted_count || 0),
      duplicateCount: Number(r.duplicate_count || 0),
      rejectedCount: Number(r.rejected_count || 0),
      missingCandlesCount: Number(r.missing_candles_count || 0),
      firstCandleTs: r.first_candle_ts ? String(r.first_candle_ts) : null,
      lastCandleTs: r.last_candle_ts ? String(r.last_candle_ts) : null,
      qualityStatus: String(r.quality_status) as DatasetRecord['qualityStatus'],
      qualityWarnings: JSON.parse(String(r.quality_warnings_json || '[]')) as string[],
      createdBy: String(r.created_by),
      createdAt: String(r.created_at),
    }));
  }

  public getDatasetById(datasetId: string): DatasetRecord | null {
    return this.listDatasets().find((d) => d.id === datasetId) ?? null;
  }

  public deleteDataset(datasetId: string): boolean {
    const res = this.db.prepare('DELETE FROM datasets WHERE id = ?').run(datasetId);
    return res.changes > 0;
  }

  public queryCandles(params: {
    symbol?: string;
    timeframe?: string;
    datasetId?: string;
    sourceId?: string;
    limit?: number;
    offset?: number;
    order?: 'ASC' | 'DESC';
  }): { candles: MarketCandle[]; total: number } {
    const where: string[] = [];
    const args: unknown[] = [];

    if (params.datasetId) {
      where.push('dataset_id = ?');
      args.push(params.datasetId);
    }
    if (params.symbol) {
      where.push('symbol = ?');
      args.push(params.symbol.toUpperCase());
    }
    if (params.timeframe) {
      where.push('timeframe = ?');
      args.push(params.timeframe);
    }
    if (params.sourceId) {
      where.push('source_id = ?');
      args.push(params.sourceId);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const total = (
      this.db.prepare(`SELECT COUNT(*) as cnt FROM market_candles ${whereSql}`).get(...args) as { cnt: number }
    ).cnt;

    const orderDir = params.order === 'ASC' ? 'ASC' : 'DESC';
    const limit = Math.min(2000, Math.max(1, params.limit ?? 300));
    const offset = Math.max(0, params.offset ?? 0);

    const rows = this.db
      .prepare(
        `SELECT * FROM market_candles ${whereSql}
         ORDER BY candle_start_ts ${orderDir}
         LIMIT ? OFFSET ?`
      )
      .all(...args, limit, offset) as Array<Record<string, unknown>>;

    const candles: MarketCandle[] = rows.map((r) => ({
      id: String(r.id),
      datasetId: r.dataset_id ? String(r.dataset_id) : null,
      symbol: String(r.symbol),
      timeframe: String(r.timeframe),
      open: Number(r.open),
      high: Number(r.high),
      low: Number(r.low),
      close: Number(r.close),
      volume: r.volume !== null && r.volume !== undefined ? Number(r.volume) : null,
      candleStartTs: String(r.candle_start_ts),
      candleCloseTs: String(r.candle_close_ts),
      sourceId: String(r.source_id),
      importTimestamp: String(r.import_timestamp),
    }));

    return { candles, total };
  }

  public getCandlesChronological(params: {
    symbol: string;
    timeframe: string;
    datasetId?: string;
    sourceId?: string;
    limit?: number;
  }): MarketCandle[] {
    const limit = Math.min(5000, Math.max(1, params.limit ?? 1000));
    const res = this.queryCandles({
      ...params,
      limit,
      offset: 0,
      order: 'DESC',
    });
    return res.candles.reverse();
  }

  public saveIndicatorResult(params: {
    symbol: string;
    timeframe: string;
    datasetId: string | null;
    candleCount: number;
    config: unknown;
    latest: unknown;
    createdBy: string;
  }) {
    this.db
      .prepare(
        `INSERT INTO indicator_results (id, symbol, timeframe, dataset_id, candle_count, config_json, latest_json, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        `ind-${crypto.randomUUID().slice(0, 8)}`,
        params.symbol.toUpperCase(),
        params.timeframe,
        params.datasetId,
        params.candleCount,
        JSON.stringify(params.config),
        JSON.stringify(params.latest),
        params.createdBy,
        new Date().toISOString()
      );
  }

  public saveHistoricalAnalysis(analysis: HistoricalPatternAnalysis, createdBy: string) {
    this.db
      .prepare(
        `INSERT INTO historical_analyses (id, symbol, timeframe, dataset_id, candle_count, payload_json, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        analysis.id,
        analysis.symbol,
        analysis.timeframe,
        analysis.datasetId,
        analysis.candleCount,
        JSON.stringify(analysis),
        createdBy,
        analysis.createdAt
      );
  }

  public listHistoricalAnalyses(limit = 20): HistoricalPatternAnalysis[] {
    const rows = this.db
      .prepare('SELECT payload_json FROM historical_analyses ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Array<{ payload_json: string }>;
    return rows.map((r) => JSON.parse(r.payload_json) as HistoricalPatternAnalysis);
  }

  public saveBacktestExperiment(exp: BacktestExperiment) {
    this.db
      .prepare(
        `INSERT INTO backtest_experiments (
          id, user_id, symbol, timeframe, dataset_id, rule_type, horizon_candles,
          train_ratio, candle_count, train_sample_size, test_sample_size,
          test_signals_triggered, directional_accuracy_pct, mae_pct, rmse_pct,
          max_drawdown_pct, virtual_cumulative_return_pct, payload_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        exp.id,
        exp.userId,
        exp.symbol,
        exp.timeframe,
        exp.datasetId,
        exp.ruleType,
        exp.horizonCandles,
        exp.trainRatio,
        exp.candleCount,
        exp.trainSampleSize,
        exp.testSampleSize,
        exp.testSignalsTriggered,
        exp.directionalAccuracyPct,
        exp.maePct,
        exp.rmsePct,
        exp.maxDrawdownPct,
        exp.virtualCumulativeReturnPct,
        JSON.stringify(exp),
        exp.createdAt
      );
  }

  public listBacktests(limit = 30): BacktestExperiment[] {
    const rows = this.db
      .prepare('SELECT payload_json FROM backtest_experiments ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Array<{ payload_json: string }>;
    return rows.map((r) => JSON.parse(r.payload_json) as BacktestExperiment);
  }

  public getOrCreateSimulationAccount(userId: string): SimulationAccount {
    const existing = this.db.prepare('SELECT * FROM simulation_accounts WHERE user_id = ?').get(userId) as
      | Record<string, unknown>
      | undefined;
    if (existing) {
      return {
        id: String(existing.id),
        userId: String(existing.user_id),
        startingBalance: Number(existing.starting_balance),
        currentBalance: Number(existing.current_balance),
        totalRuns: Number(existing.total_runs),
        wins: Number(existing.wins),
        losses: Number(existing.losses),
        ties: Number(existing.ties),
        netPnl: Number(existing.net_pnl),
        updatedAt: String(existing.updated_at),
      };
    }
    const id = `simacc-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO simulation_accounts (id, user_id, starting_balance, current_balance, total_runs, wins, losses, ties, net_pnl, updated_at)
         VALUES (?, ?, 10000, 10000, 0, 0, 0, 0, 0, ?)`
      )
      .run(id, userId, now);
    return {
      id,
      userId,
      startingBalance: 10000,
      currentBalance: 10000,
      totalRuns: 0,
      wins: 0,
      losses: 0,
      ties: 0,
      netPnl: 0,
      updatedAt: now,
    };
  }

  public resetSimulationAccount(userId: string, startingBalance = 10000): SimulationAccount {
    const acc = this.getOrCreateSimulationAccount(userId);
    const now = new Date().toISOString();
    const safeBalance = Math.min(1_000_000, Math.max(100, Number(startingBalance) || 10000));
    const tx = this.db.transaction(() => {
      this.db.prepare('DELETE FROM simulation_records WHERE account_id = ?').run(acc.id);
      this.db
        .prepare(
          `UPDATE simulation_accounts
           SET starting_balance = ?, current_balance = ?, total_runs = 0, wins = 0, losses = 0, ties = 0, net_pnl = 0, updated_at = ?
           WHERE id = ?`
        )
        .run(safeBalance, safeBalance, now, acc.id);
    });
    tx();
    return this.getOrCreateSimulationAccount(userId);
  }

  public addSimulationRecord(record: Omit<SimulationRecord, 'id' | 'createdAt' | 'isDemoOnly'>): {
    record: SimulationRecord;
    account: SimulationAccount;
  } {
    const id = `sim-${crypto.randomUUID().slice(0, 8)}`;
    const createdAt = new Date().toISOString();

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO simulation_records (
            id, user_id, account_id, symbol, timeframe, dataset_id,
            hypothesis_direction, virtual_stake, payout_rate, entry_price,
            exit_price, entry_ts, exit_ts, pnl, balance_after, outcome,
            notes, is_demo_only, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
        )
        .run(
          id,
          record.userId,
          record.accountId,
          record.symbol.toUpperCase(),
          record.timeframe,
          record.datasetId,
          record.hypothesisDirection,
          record.virtualStake,
          record.payoutRate,
          record.entryPrice,
          record.exitPrice,
          record.entryTs,
          record.exitTs,
          record.pnl,
          record.balanceAfter,
          record.outcome,
          record.notes,
          createdAt
        );

      this.db
        .prepare(
          `UPDATE simulation_accounts
           SET current_balance = ?,
               total_runs = total_runs + 1,
               wins = wins + ?,
               losses = losses + ?,
               ties = ties + ?,
               net_pnl = net_pnl + ?,
               updated_at = ?
           WHERE id = ?`
        )
        .run(
          record.balanceAfter,
          record.outcome === 'WIN' ? 1 : 0,
          record.outcome === 'LOSS' ? 1 : 0,
          record.outcome === 'TIE' ? 1 : 0,
          record.pnl,
          createdAt,
          record.accountId
        );
    });
    tx();

    return {
      record: { ...record, id, isDemoOnly: true, createdAt },
      account: this.getOrCreateSimulationAccount(record.userId),
    };
  }

  public listSimulationRecords(userId: string, limit = 100): SimulationRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM simulation_records WHERE user_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(userId, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      accountId: String(r.account_id),
      symbol: String(r.symbol),
      timeframe: String(r.timeframe),
      datasetId: r.dataset_id ? String(r.dataset_id) : null,
      hypothesisDirection: String(r.hypothesis_direction) as 'UP' | 'DOWN',
      virtualStake: Number(r.virtual_stake),
      payoutRate: Number(r.payout_rate),
      entryPrice: Number(r.entry_price),
      exitPrice: Number(r.exit_price),
      entryTs: String(r.entry_ts),
      exitTs: String(r.exit_ts),
      pnl: Number(r.pnl),
      balanceAfter: Number(r.balance_after),
      outcome: String(r.outcome) as 'WIN' | 'LOSS' | 'TIE',
      notes: String(r.notes || ''),
      isDemoOnly: Boolean(r.is_demo_only),
      createdAt: String(r.created_at),
    }));
  }

  public saveImageAnalysis(item: ImageAnalysisRecord) {
    const payload = {
      visibleElements: item.visibleElements,
      inferredContext: item.inferredContext,
      unverifiedOrMissing: item.unverifiedOrMissing,
      detectedIndicators: item.detectedIndicators,
      detectedPatterns: item.detectedPatterns,
      supportResistanceNotes: item.supportResistanceNotes,
      educationalSummary: item.educationalSummary,
      limitationsNote: item.limitationsNote,
    };
    this.db
      .prepare(
        `INSERT INTO image_analyses (
          id, user_id, title, symbol_hint, timeframe_hint, question,
          image_mime_type, image_data_url, compared_with_image_id, payload_json, model_used, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        item.id,
        item.userId,
        item.title,
        item.symbolHint,
        item.timeframeHint,
        item.question,
        item.imageMimeType,
        item.imageDataUrl,
        item.comparedWithImageId,
        JSON.stringify(payload),
        item.modelUsed,
        item.createdAt
      );
  }

  public listImageAnalyses(limit = 30): ImageAnalysisRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM image_analyses ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => {
      const p = JSON.parse(String(r.payload_json)) as Omit<
        ImageAnalysisRecord,
        | 'id'
        | 'userId'
        | 'title'
        | 'symbolHint'
        | 'timeframeHint'
        | 'question'
        | 'imageMimeType'
        | 'imageDataUrl'
        | 'comparedWithImageId'
        | 'modelUsed'
        | 'createdAt'
      >;
      return {
        id: String(r.id),
        userId: String(r.user_id),
        title: String(r.title),
        symbolHint: String(r.symbol_hint),
        timeframeHint: String(r.timeframe_hint),
        question: String(r.question),
        imageMimeType: String(r.image_mime_type),
        imageDataUrl: String(r.image_data_url),
        comparedWithImageId: r.compared_with_image_id ? String(r.compared_with_image_id) : null,
        visibleElements: p.visibleElements ?? [],
        inferredContext: p.inferredContext ?? [],
        unverifiedOrMissing: p.unverifiedOrMissing ?? [],
        detectedIndicators: p.detectedIndicators ?? [],
        detectedPatterns: p.detectedPatterns ?? [],
        supportResistanceNotes: p.supportResistanceNotes ?? [],
        educationalSummary: p.educationalSummary ?? '',
        limitationsNote: p.limitationsNote ?? '',
        modelUsed: String(r.model_used),
        createdAt: String(r.created_at),
      };
    });
  }

  public deleteImageAnalysis(id: string): boolean {
    const res = this.db.prepare('DELETE FROM image_analyses WHERE id = ?').run(id);
    return res.changes > 0;
  }

  public saveResearchSession(session: Omit<ResearchSessionRecord, 'id' | 'createdAt'>): ResearchSessionRecord {
    const id = `rses-${crypto.randomUUID().slice(0, 8)}`;
    const createdAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO research_sessions (
          id, user_id, user_name, session_type, symbol, timeframe, dataset_id,
          question, response_markdown, grounded_metadata_json, model_used, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        session.userId,
        session.userName,
        session.sessionType,
        session.symbol,
        session.timeframe,
        session.datasetId,
        session.question,
        session.responseMarkdown,
        JSON.stringify(session.groundedMetadata),
        session.modelUsed,
        createdAt
      );
    return { ...session, id, createdAt };
  }

  public listResearchSessions(limit = 30): ResearchSessionRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM research_sessions ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      userName: String(r.user_name),
      sessionType: String(r.session_type) as ResearchSessionRecord['sessionType'],
      symbol: String(r.symbol),
      timeframe: String(r.timeframe),
      datasetId: r.dataset_id ? String(r.dataset_id) : null,
      question: String(r.question),
      responseMarkdown: String(r.response_markdown),
      groundedMetadata: JSON.parse(String(r.grounded_metadata_json || '{}')) as Record<string, unknown>,
      modelUsed: String(r.model_used),
      createdAt: String(r.created_at),
    }));
  }

  public createJournalEntry(entry: Omit<ResearchJournalEntry, 'id' | 'createdAt' | 'updatedAt'>): ResearchJournalEntry {
    const id = `jrnl-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO research_journal (
          id, user_id, author_name, title, symbol, timeframe, notes, tags_json,
          linked_image_id, linked_backtest_id, indicator_snapshot_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        entry.userId,
        entry.authorName,
        entry.title,
        entry.symbol,
        entry.timeframe,
        entry.notes,
        JSON.stringify(entry.tags),
        entry.linkedImageId,
        entry.linkedBacktestId,
        entry.indicatorSnapshot ? JSON.stringify(entry.indicatorSnapshot) : null,
        now,
        now
      );
    return { ...entry, id, createdAt: now, updatedAt: now };
  }

  public listJournalEntries(search?: string): ResearchJournalEntry[] {
    const rows = search?.trim()
      ? (this.db
          .prepare(
            `SELECT * FROM research_journal
             WHERE title LIKE ? OR notes LIKE ? OR symbol LIKE ? OR tags_json LIKE ?
             ORDER BY updated_at DESC LIMIT 100`
          )
          .all(`%${search.trim()}%`, `%${search.trim()}%`, `%${search.trim()}%`, `%${search.trim()}%`) as Array<
          Record<string, unknown>
        >)
      : (this.db.prepare('SELECT * FROM research_journal ORDER BY updated_at DESC LIMIT 100').all() as Array<
          Record<string, unknown>
        >);

    return rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      authorName: String(r.author_name),
      title: String(r.title),
      symbol: String(r.symbol),
      timeframe: String(r.timeframe),
      notes: String(r.notes),
      tags: JSON.parse(String(r.tags_json || '[]')) as string[],
      linkedImageId: r.linked_image_id ? String(r.linked_image_id) : null,
      linkedBacktestId: r.linked_backtest_id ? String(r.linked_backtest_id) : null,
      indicatorSnapshot: r.indicator_snapshot_json
        ? (JSON.parse(String(r.indicator_snapshot_json)) as Record<string, unknown>)
        : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  public getJournalEntry(id: string): ResearchJournalEntry | null {
    return this.listJournalEntries().find((j) => j.id === id) ?? null;
  }

  public updateJournalEntry(
    id: string,
    updates: Partial<{ title: string; symbol: string; timeframe: string; notes: string; tags: string[] }>
  ): ResearchJournalEntry | null {
    const existing = this.getJournalEntry(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE research_journal
         SET title = ?, symbol = ?, timeframe = ?, notes = ?, tags_json = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        updates.title ?? existing.title,
        updates.symbol ?? existing.symbol,
        updates.timeframe ?? existing.timeframe,
        updates.notes ?? existing.notes,
        JSON.stringify(updates.tags ?? existing.tags),
        now,
        id
      );
    return this.getJournalEntry(id);
  }

  public deleteJournalEntry(id: string): boolean {
    const res = this.db.prepare('DELETE FROM research_journal WHERE id = ?').run(id);
    return res.changes > 0;
  }

  public saveReport(report: ResearchReportRecord) {
    this.db
      .prepare(
        `INSERT INTO research_reports (
          id, user_id, title, symbol, timeframe, data_source_name,
          dataset_id, sample_size, data_quality_status, payload_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        report.id,
        report.userId,
        report.title,
        report.symbol,
        report.timeframe,
        report.dataSourceName,
        report.datasetId,
        report.sampleSize,
        report.dataQualityStatus,
        JSON.stringify(report.reportPayload),
        report.createdAt
      );
  }

  public listReports(limit = 50): ResearchReportRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM research_reports ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      title: String(r.title),
      symbol: String(r.symbol),
      timeframe: String(r.timeframe),
      dataSourceName: String(r.data_source_name),
      datasetId: r.dataset_id ? String(r.dataset_id) : null,
      sampleSize: Number(r.sample_size),
      dataQualityStatus: String(r.data_quality_status),
      reportPayload: JSON.parse(String(r.payload_json)) as ResearchReportRecord['reportPayload'],
      createdAt: String(r.created_at),
    }));
  }

  public getReportById(id: string): ResearchReportRecord | null {
    const row = this.db.prepare('SELECT * FROM research_reports WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      userId: String(row.user_id),
      title: String(row.title),
      symbol: String(row.symbol),
      timeframe: String(row.timeframe),
      dataSourceName: String(row.data_source_name),
      datasetId: row.dataset_id ? String(row.dataset_id) : null,
      sampleSize: Number(row.sample_size),
      dataQualityStatus: String(row.data_quality_status),
      reportPayload: JSON.parse(String(row.payload_json)) as ResearchReportRecord['reportPayload'],
      createdAt: String(row.created_at),
    };
  }

  public listSystemLogs(limit = 100): QuotexSystemLog[] {
    const rows = this.db
      .prepare('SELECT * FROM system_logs ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      level: String(r.level) as QuotexSystemLog['level'],
      component: String(r.component),
      message: String(r.message),
      details: r.details ? String(r.details) : null,
      createdAt: String(r.created_at),
    }));
  }

  public getDashboardOverview(userId: string, worker: QuotexWorkerState): QuotexDashboardOverview {
    const scalar = (sql: string, ...args: unknown[]) =>
      (this.db.prepare(sql).get(...args) as { cnt: number }).cnt;

    const pairs = this.listMonitoredPairs();
    const sources = this.listSources();
    const simAcc = this.getOrCreateSimulationAccount(userId);
    const lastUpdateRow = this.db
      .prepare('SELECT MAX(last_updated_at) as latest FROM monitored_pairs')
      .get() as { latest: string | null };

    const warnings: string[] = [];
    for (const p of pairs) {
      if (p.connectionStatus === 'Degraded' || p.connectionStatus === 'Disconnected') {
        warnings.push(`${p.symbol}: ${p.lastError || `Connection status is ${p.connectionStatus}.`}`);
      } else if (p.candleCount === 0) {
        warnings.push(`${p.symbol}: No stored candles yet. Sync external feed or import historical CSV.`);
      } else if (p.qualityWarning) {
        warnings.push(`${p.symbol}: ${p.qualityWarning}`);
      }
    }

    return {
      metrics: {
        totalResearchSessions: scalar('SELECT COUNT(*) as cnt FROM research_sessions'),
        monitoredPairsCount: pairs.length,
        availableDatasetsCount: scalar('SELECT COUNT(*) as cnt FROM datasets'),
        historicalAnalysesCount: scalar('SELECT COUNT(*) as cnt FROM historical_analyses'),
        backtestingExperimentsCount: scalar('SELECT COUNT(*) as cnt FROM backtest_experiments'),
        simulationTotalRuns: simAcc.totalRuns,
        simulationNetPnl: Number(simAcc.netPnl.toFixed(2)),
        simulationBalance: Number(simAcc.currentBalance.toFixed(2)),
        imageAnalysesCount: scalar('SELECT COUNT(*) as cnt FROM image_analyses'),
        journalEntriesCount: scalar('SELECT COUNT(*) as cnt FROM research_journal'),
        reportsCount: scalar('SELECT COUNT(*) as cnt FROM research_reports'),
        totalCandlesStored: scalar('SELECT COUNT(*) as cnt FROM market_candles'),
        lastSuccessfulDataUpdate: lastUpdateRow.latest ?? null,
      },
      pairs,
      sources,
      worker,
      dataQualityWarnings: Array.from(new Set(warnings)).slice(0, 8),
      recentSessions: this.listResearchSessions(8),
      recentAnalyses: this.listHistoricalAnalyses(5),
    };
  }
}

export const quotexDb = new QuotexDatabase();
