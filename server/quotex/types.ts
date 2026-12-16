export type PairConnectionStatus =
  | 'Connected'
  | 'Degraded'
  | 'Setup Required'
  | 'Rate Limited'
  | 'Disconnected'
  | 'Idle';

export type SyncStatus =
  | 'Verified Sync'
  | 'External Reference Only'
  | 'Mismatch Warning'
  | 'Insufficient Data'
  | 'Paused';

export interface MonitoredPair {
  id: string;
  slotOrder: number;
  symbol: string;
  timeframe: string;
  enabled: boolean;
  sourceId: string;
  connectionStatus: PairConnectionStatus;
  syncStatus: SyncStatus;
  lastCandleTs: string | null;
  lastPrice: number | null;
  lastUpdatedAt: string | null;
  lastError: string | null;
  reconnectAttempts: number;
  nextRetryAt: string | null;
  candleCount: number;
  qualityWarning: string | null;
}

export type MarketProviderType =
  | 'csv_import'
  | 'frankfurter_ecb'
  | 'twelvedata_free'
  | 'alphavantage_free'
  | 'paid_blocked';

export interface MarketDataSource {
  id: string;
  name: string;
  providerType: MarketProviderType;
  billingTier: 'free' | 'paid';
  enabled: boolean;
  requiresApiKey: boolean;
  apiKeyConfigured: boolean;
  supportsOneMinute: boolean;
  isOfficialQuotexFeed: boolean;
  status: PairConnectionStatus | 'Blocked (Paid)';
  rateLimitPerMinute: number;
  dailyLimit: number;
  usedToday: number;
  disclaimer: string;
  lastCheckedAt: string | null;
  lastMessage: string | null;
}

export interface MarketCandle {
  id: string;
  datasetId: string | null;
  symbol: string;
  timeframe: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
  candleStartTs: string;
  candleCloseTs: string;
  sourceId: string;
  importTimestamp: string;
}

export interface DatasetRecord {
  id: string;
  name: string;
  symbol: string;
  timeframe: string;
  sourceId: string;
  sourceName: string;
  timezoneOriginal: string;
  candleCount: number;
  insertedCount: number;
  duplicateCount: number;
  rejectedCount: number;
  missingCandlesCount: number;
  firstCandleTs: string | null;
  lastCandleTs: string | null;
  qualityStatus: 'Healthy' | 'Minor Gaps' | 'Low Sample' | 'Uncertain Sync';
  qualityWarnings: string[];
  createdBy: string;
  createdAt: string;
}

export interface IndicatorPeriodConfig {
  rsiPeriod: number;
  macdFast: number;
  macdSlow: number;
  macdSignal: number;
  smaPeriod: number;
  emaFast: number;
  emaSlow: number;
  bbPeriod: number;
  bbStdDev: number;
  atrPeriod: number;
  stochK: number;
  stochD: number;
  adxPeriod: number;
  srLookback: number;
}

export const DEFAULT_INDICATOR_CONFIG: IndicatorPeriodConfig = {
  rsiPeriod: 14,
  macdFast: 12,
  macdSlow: 26,
  macdSignal: 9,
  smaPeriod: 20,
  emaFast: 9,
  emaSlow: 21,
  bbPeriod: 20,
  bbStdDev: 2,
  atrPeriod: 14,
  stochK: 14,
  stochD: 3,
  adxPeriod: 14,
  srLookback: 40,
};

export interface SupportResistanceLevel {
  type: 'support' | 'resistance';
  price: number;
  touches: number;
  lastTouchedTs: string;
}

export interface IndicatorSeriesResult {
  symbol: string;
  timeframe: string;
  candleCount: number;
  insufficientDataWarnings: string[];
  config: IndicatorPeriodConfig;
  timestamps: string[];
  sma: Array<number | null>;
  emaFast: Array<number | null>;
  emaSlow: Array<number | null>;
  rsi: Array<number | null>;
  macdLine: Array<number | null>;
  macdSignal: Array<number | null>;
  macdHistogram: Array<number | null>;
  bbUpper: Array<number | null>;
  bbMiddle: Array<number | null>;
  bbLower: Array<number | null>;
  atr: Array<number | null>;
  stochK: Array<number | null>;
  stochD: Array<number | null>;
  adx: Array<number | null>;
  plusDi: Array<number | null>;
  minusDi: Array<number | null>;
  supportLevels: SupportResistanceLevel[];
  resistanceLevels: SupportResistanceLevel[];
  latest: {
    timestamp: string | null;
    close: number | null;
    sma: number | null;
    emaFast: number | null;
    emaSlow: number | null;
    rsi: number | null;
    macdLine: number | null;
    macdSignal: number | null;
    macdHistogram: number | null;
    bbUpper: number | null;
    bbMiddle: number | null;
    bbLower: number | null;
    atr: number | null;
    stochK: number | null;
    stochD: number | null;
    adx: number | null;
    trendLabel: 'Bullish Slope' | 'Bearish Slope' | 'Neutral / Flat' | 'Insufficient Data';
    volatilityLabel: 'Low' | 'Normal' | 'Elevated' | 'Insufficient Data';
  };
}

export interface SyncAuditReport {
  symbol: string;
  timeframe: string;
  totalCandles: number;
  firstTs: string | null;
  lastTs: string | null;
  latestAgeMinutes: number | null;
  missingIntervalsCount: number;
  missingIntervalsSample: Array<{ expectedStartTs: string; gapMinutes: number }>;
  nonAlignedTimestampsCount: number;
  delayedFeedWarning: string | null;
  feedComparison?: {
    sourceAName: string;
    sourceBName: string;
    overlappingMinutes: number;
    meanAbsPriceDiff: number;
    maxAbsPriceDiff: number;
    timestampMismatchCount: number;
    priceMismatchCount: number;
  };
  syncStatus: SyncStatus;
  comparativeAnalysisPaused: boolean;
  warnings: string[];
}

export interface PatternMatchSummary {
  patternName: string;
  occurrencesTotal: number;
  trainOccurrences: number;
  validationOccurrences: number;
  testOccurrences: number;
  horizon1UpRate: number | null;
  horizon3UpRate: number | null;
  horizon5UpRate: number | null;
  avgReturn1Pct: number | null;
  recentInstances: Array<{ timestamp: string; direction: 'bullish' | 'bearish' | 'neutral'; close: number }>;
  lowSampleWarning: boolean;
}

export interface ChronologicalSplitSummary {
  trainCount: number;
  validationCount: number;
  testCount: number;
  trainRange: { start: string | null; end: string | null };
  validationRange: { start: string | null; end: string | null };
  testRange: { start: string | null; end: string | null };
  noLookaheadVerified: boolean;
}

export interface HistoricalPatternAnalysis {
  id: string;
  symbol: string;
  timeframe: string;
  datasetId: string | null;
  candleCount: number;
  split: ChronologicalSplitSummary;
  currentRegime: {
    trend: 'Uptrend' | 'Downtrend' | 'Sideways' | 'Insufficient Data';
    volatility: 'Low' | 'Normal' | 'Elevated' | 'Insufficient Data';
    confluenceSignals: string[];
  };
  patterns: PatternMatchSummary[];
  datasetQualityScore: 'Adequate' | 'Low Sample' | 'Insufficient Data';
  limitations: string[];
  disclaimer: string;
  createdAt: string;
}

export type BacktestRuleType =
  | 'rsi_oversold_rebound'
  | 'rsi_overbought_pullback'
  | 'ema_crossover_bullish'
  | 'bollinger_lower_reversion'
  | 'bullish_engulfing_trend';

export interface BacktestConfig {
  datasetId?: string;
  symbol: string;
  timeframe: string;
  ruleType: BacktestRuleType;
  horizonCandles: number;
  trainRatio: number;
  rsiLow?: number;
  rsiHigh?: number;
  emaFast?: number;
  emaSlow?: number;
}

export interface BacktestExperiment {
  id: string;
  userId: string;
  symbol: string;
  timeframe: string;
  datasetId: string | null;
  ruleType: BacktestRuleType;
  horizonCandles: number;
  trainRatio: number;
  candleCount: number;
  trainSampleSize: number;
  testSampleSize: number;
  testSignalsTriggered: number;
  directionalAccuracyPct: number;
  maePct: number;
  rmsePct: number;
  maxDrawdownPct: number;
  virtualCumulativeReturnPct: number;
  confusionMatrix: {
    truePositive: number;
    falsePositive: number;
    trueNegative: number;
    falseNegative: number;
  };
  equityCurve: Array<{ index: number; timestamp: string; equityPct: number }>;
  assumptions: string[];
  limitations: string[];
  configJson: BacktestConfig;
  createdAt: string;
}

export interface SimulationAccount {
  id: string;
  userId: string;
  startingBalance: number;
  currentBalance: number;
  totalRuns: number;
  wins: number;
  losses: number;
  ties: number;
  netPnl: number;
  updatedAt: string;
}

export interface SimulationRecord {
  id: string;
  userId: string;
  accountId: string;
  symbol: string;
  timeframe: string;
  datasetId: string | null;
  hypothesisDirection: 'UP' | 'DOWN';
  virtualStake: number;
  payoutRate: number;
  entryPrice: number;
  exitPrice: number;
  entryTs: string;
  exitTs: string;
  pnl: number;
  balanceAfter: number;
  outcome: 'WIN' | 'LOSS' | 'TIE';
  notes: string;
  isDemoOnly: boolean;
  createdAt: string;
}

export interface ImageAnalysisRecord {
  id: string;
  userId: string;
  title: string;
  symbolHint: string;
  timeframeHint: string;
  question: string;
  imageMimeType: string;
  imageDataUrl: string;
  comparedWithImageId: string | null;
  visibleElements: string[];
  inferredContext: string[];
  unverifiedOrMissing: string[];
  detectedIndicators: string[];
  detectedPatterns: string[];
  supportResistanceNotes: string[];
  educationalSummary: string;
  limitationsNote: string;
  modelUsed: string;
  createdAt: string;
}

export interface ResearchSessionRecord {
  id: string;
  userId: string;
  userName: string;
  sessionType: 'ai_assistant' | 'indicator_study' | 'pattern_research' | 'sync_audit';
  symbol: string;
  timeframe: string;
  datasetId: string | null;
  question: string;
  responseMarkdown: string;
  groundedMetadata: Record<string, unknown>;
  modelUsed: string;
  createdAt: string;
}

export interface ResearchJournalEntry {
  id: string;
  userId: string;
  authorName: string;
  title: string;
  symbol: string;
  timeframe: string;
  notes: string;
  tags: string[];
  linkedImageId: string | null;
  linkedBacktestId: string | null;
  indicatorSnapshot: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

export interface ResearchReportRecord {
  id: string;
  userId: string;
  title: string;
  symbol: string;
  timeframe: string;
  dataSourceName: string;
  datasetId: string | null;
  sampleSize: number;
  dataQualityStatus: string;
  reportPayload: {
    generatedAt: string;
    symbol: string;
    timeframe: string;
    dataSourceName: string;
    dataTimestampRange: { first: string | null; last: string | null };
    sampleSize: number;
    dataQualityStatus: string;
    syncStatus: string;
    indicatorSnapshot: Record<string, unknown>;
    patternFindings: Array<Record<string, unknown>>;
    backtestSummary: Record<string, unknown> | null;
    aiExplanation: string;
    uncertaintyAndLimitations: string[];
  };
  createdAt: string;
}

export interface QuotexSystemLog {
  id: string;
  level: 'info' | 'warn' | 'error';
  component: string;
  message: string;
  details: string | null;
  createdAt: string;
}

export interface QuotexWorkerState {
  running: boolean;
  intervalSeconds: number;
  lastCycleAt: string | null;
  nextCycleAt: string | null;
  cycleCount: number;
  lastCycleSummary: string;
  standaloneSupported: boolean;
}

export interface QuotexDashboardOverview {
  metrics: {
    totalResearchSessions: number;
    monitoredPairsCount: number;
    availableDatasetsCount: number;
    historicalAnalysesCount: number;
    backtestingExperimentsCount: number;
    simulationTotalRuns: number;
    simulationNetPnl: number;
    simulationBalance: number;
    imageAnalysesCount: number;
    journalEntriesCount: number;
    reportsCount: number;
    totalCandlesStored: number;
    lastSuccessfulDataUpdate: string | null;
  };
  pairs: MonitoredPair[];
  sources: MarketDataSource[];
  worker: QuotexWorkerState;
  dataQualityWarnings: string[];
  recentSessions: ResearchSessionRecord[];
  recentAnalyses: HistoricalPatternAnalysis[];
}
