import type { MarketCandle, MarketProviderType, PairConnectionStatus } from './types.ts';
import { normalizeTimestampToUtcBoundary, validateOhlcValues } from './validation.ts';

export interface FetchCandlesRequest {
  symbol: string;
  timeframe: string;
  outputSize?: number;
}

export interface FetchCandlesResult {
  ok: boolean;
  sourceId: string;
  sourceName: string;
  actualTimeframe: string;
  supportsOneMinute: boolean;
  candles: Array<Omit<MarketCandle, 'id' | 'datasetId'>>;
  status: PairConnectionStatus;
  message: string;
  rateLimited?: boolean;
  disclaimer: string;
}

export interface MarketDataAdapter {
  readonly sourceId: string;
  readonly providerType: MarketProviderType;
  readonly name: string;
  readonly billingTier: 'free' | 'paid';
  readonly supportsOneMinute: boolean;
  isConfigured(): boolean;
  fetchCandles(req: FetchCandlesRequest): Promise<FetchCandlesResult>;
}

function splitFxSymbol(symbol: string): { base: string; quote: string } | null {
  const clean = symbol.toUpperCase().replace(/[^A-Z/]/g, '');
  if (clean.includes('/')) {
    const [base, quote] = clean.split('/');
    if (base?.length === 3 && quote?.length === 3) return { base, quote };
  }
  if (clean.length === 6) {
    return { base: clean.slice(0, 3), quote: clean.slice(3, 6) };
  }
  return null;
}

export class FrankfurterEcbAdapter implements MarketDataAdapter {
  readonly sourceId = 'src-frankfurter-ecb';
  readonly providerType = 'frankfurter_ecb' as const;
  readonly name = 'Frankfurter ECB FX Reference';
  readonly billingTier = 'free' as const;
  readonly supportsOneMinute = false;

  isConfigured(): boolean {
    return true; // Zero API key required
  }

  async fetchCandles(req: FetchCandlesRequest): Promise<FetchCandlesResult> {
    const pair = splitFxSymbol(req.symbol);
    const disclaimer =
      'Free ECB daily reference FX rates via api.frankfurter.app. Does NOT provide 1-minute live candles; labeled as External Daily Reference Feed.';
    if (!pair) {
      return {
        ok: false,
        sourceId: this.sourceId,
        sourceName: this.name,
        actualTimeframe: '1d',
        supportsOneMinute: false,
        candles: [],
        status: 'Disconnected',
        message: `Invalid FX pair format "${req.symbol}". Expected format like EUR/USD.`,
        disclaimer,
      };
    }

    try {
      const end = new Date();
      const start = new Date(end.getTime() - 90 * 24 * 60 * 60_000);
      const startStr = start.toISOString().slice(0, 10);
      const endStr = end.toISOString().slice(0, 10);
      const url = `https://api.frankfurter.app/${startStr}..${endStr}?from=${encodeURIComponent(
        pair.base
      )}&to=${encodeURIComponent(pair.quote)}`;

      const res = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(12_000),
      });

      if (!res.ok) {
        return {
          ok: false,
          sourceId: this.sourceId,
          sourceName: this.name,
          actualTimeframe: '1d',
          supportsOneMinute: false,
          candles: [],
          status: res.status === 429 ? 'Rate Limited' : 'Degraded',
          rateLimited: res.status === 429,
          message: `Frankfurter ECB endpoint returned HTTP ${res.status}.`,
          disclaimer,
        };
      }

      const json = (await res.json()) as { rates?: Record<string, Record<string, number>> };
      const entries = Object.entries(json.rates || {}).sort(([a], [b]) => a.localeCompare(b));
      if (entries.length === 0) {
        return {
          ok: false,
          sourceId: this.sourceId,
          sourceName: this.name,
          actualTimeframe: '1d',
          supportsOneMinute: false,
          candles: [],
          status: 'Degraded',
          message: `Frankfurter returned no historical rates for ${pair.base}/${pair.quote}.`,
          disclaimer,
        };
      }

      const importTimestamp = new Date().toISOString();
      const candles: Array<Omit<MarketCandle, 'id' | 'datasetId'>> = [];

      let prevClose: number | null = null;
      for (const [dateStr, rateMap] of entries) {
        const close = Number(rateMap[pair.quote]);
        if (!Number.isFinite(close) || close <= 0) continue;
        const open = prevClose ?? close;
        const high = Math.max(open, close);
        const low = Math.min(open, close);
        prevClose = close;

        const norm = normalizeTimestampToUtcBoundary(`${dateStr}T00:00:00Z`, '1d', 0);
        if (!norm) continue;
        const check = validateOhlcValues({ open, high, low, close, volume: null });
        if (!check.valid) continue;

        candles.push({
          symbol: `${pair.base}/${pair.quote}`,
          timeframe: '1d',
          open,
          high,
          low,
          close,
          volume: null,
          candleStartTs: norm.startTs,
          candleCloseTs: norm.closeTs,
          sourceId: this.sourceId,
          importTimestamp,
        });
      }

      return {
        ok: true,
        sourceId: this.sourceId,
        sourceName: this.name,
        actualTimeframe: '1d',
        supportsOneMinute: false,
        candles,
        status: 'Connected',
        message: `Fetched ${candles.length} daily ECB reference rates for ${pair.base}/${pair.quote}. Note: Daily reference only (not 1m live candles).`,
        disclaimer,
      };
    } catch (err) {
      return {
        ok: false,
        sourceId: this.sourceId,
        sourceName: this.name,
        actualTimeframe: '1d',
        supportsOneMinute: false,
        candles: [],
        status: 'Disconnected',
        message: `Frankfurter network error: ${err instanceof Error ? err.message : String(err)}`,
        disclaimer,
      };
    }
  }
}

export class TwelveDataFreeAdapter implements MarketDataAdapter {
  readonly sourceId = 'src-twelvedata-free';
  readonly providerType = 'twelvedata_free' as const;
  readonly name = 'Twelve Data FX (Free Tier)';
  readonly billingTier = 'free' as const;
  readonly supportsOneMinute = true;

  private getKey(): string | null {
    const k = process.env.TWELVE_DATA_API_KEY?.trim();
    if (!k || k.startsWith('MY_')) return null;
    return k;
  }

  isConfigured(): boolean {
    return this.getKey() !== null;
  }

  async fetchCandles(req: FetchCandlesRequest): Promise<FetchCandlesResult> {
    const disclaimer =
      'External Reference Feed (Twelve Data Free Tier: max 8 req/min, 800/day). NOT Quotex official or OTC live feed.';
    const apiKey = this.getKey();
    if (!apiKey) {
      return {
        ok: false,
        sourceId: this.sourceId,
        sourceName: this.name,
        actualTimeframe: req.timeframe || '1m',
        supportsOneMinute: true,
        candles: [],
        status: 'Setup Required',
        message: 'TWELVE_DATA_API_KEY is not configured in server secrets.',
        disclaimer,
      };
    }

    const pair = splitFxSymbol(req.symbol);
    if (!pair) {
      return {
        ok: false,
        sourceId: this.sourceId,
        sourceName: this.name,
        actualTimeframe: req.timeframe || '1m',
        supportsOneMinute: true,
        candles: [],
        status: 'Disconnected',
        message: `Invalid FX symbol "${req.symbol}".`,
        disclaimer,
      };
    }

    const intervalMap: Record<string, string> = {
      '1m': '1min',
      '5m': '5min',
      '15m': '15min',
      '1h': '1h',
      '1d': '1day',
    };
    const tf = intervalMap[req.timeframe] ? req.timeframe : '1m';
    const tdInterval = intervalMap[tf];
    const outputsize = Math.min(200, Math.max(10, req.outputSize ?? 60));

    try {
      const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(
        `${pair.base}/${pair.quote}`
      )}&interval=${encodeURIComponent(tdInterval)}&outputsize=${outputsize}&timezone=UTC&apikey=${encodeURIComponent(
        apiKey
      )}`;

      const res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
      const data = (await res.json()) as {
        status?: string;
        code?: number;
        message?: string;
        values?: Array<{
          datetime: string;
          open: string;
          high: string;
          low: string;
          close: string;
          volume?: string;
        }>;
      };

      if (!res.ok || data.status === 'error' || !Array.isArray(data.values)) {
        const isRateLimit = res.status === 429 || data.code === 429 || (data.message || '').toLowerCase().includes('credit');
        return {
          ok: false,
          sourceId: this.sourceId,
          sourceName: this.name,
          actualTimeframe: tf,
          supportsOneMinute: true,
          candles: [],
          status: isRateLimit ? 'Rate Limited' : 'Degraded',
          rateLimited: isRateLimit,
          message: data.message || `Twelve Data returned HTTP ${res.status}.`,
          disclaimer,
        };
      }

      const importTimestamp = new Date().toISOString();
      const candles: Array<Omit<MarketCandle, 'id' | 'datasetId'>> = [];

      for (const row of data.values) {
        const norm = normalizeTimestampToUtcBoundary(row.datetime, tf, 0);
        if (!norm) continue;
        const open = Number(row.open);
        const high = Number(row.high);
        const low = Number(row.low);
        const close = Number(row.close);
        const volume = row.volume ? Number(row.volume) : null;
        if (!validateOhlcValues({ open, high, low, close, volume }).valid) continue;

        candles.push({
          symbol: `${pair.base}/${pair.quote}`,
          timeframe: tf,
          open,
          high,
          low,
          close,
          volume,
          candleStartTs: norm.startTs,
          candleCloseTs: norm.closeTs,
          sourceId: this.sourceId,
          importTimestamp,
        });
      }

      candles.sort((a, b) => a.candleStartTs.localeCompare(b.candleStartTs));

      return {
        ok: true,
        sourceId: this.sourceId,
        sourceName: this.name,
        actualTimeframe: tf,
        supportsOneMinute: true,
        candles,
        status: 'Connected',
        message: `Fetched ${candles.length} ${tf} reference candles for ${pair.base}/${pair.quote}.`,
        disclaimer,
      };
    } catch (err) {
      return {
        ok: false,
        sourceId: this.sourceId,
        sourceName: this.name,
        actualTimeframe: tf,
        supportsOneMinute: true,
        candles: [],
        status: 'Disconnected',
        message: `Twelve Data network error: ${err instanceof Error ? err.message : String(err)}`,
        disclaimer,
      };
    }
  }
}

export class AlphaVantageFreeAdapter implements MarketDataAdapter {
  readonly sourceId = 'src-alphavantage-free';
  readonly providerType = 'alphavantage_free' as const;
  readonly name = 'Alpha Vantage FX (Free Tier)';
  readonly billingTier = 'free' as const;
  readonly supportsOneMinute = false;

  private getKey(): string | null {
    const k = process.env.ALPHA_VANTAGE_API_KEY?.trim();
    if (!k || k.startsWith('MY_')) return null;
    return k;
  }

  isConfigured(): boolean {
    return this.getKey() !== null;
  }

  async fetchCandles(req: FetchCandlesRequest): Promise<FetchCandlesResult> {
    const disclaimer =
      'Alpha Vantage Free Tier supports daily FX candles (25/day limit). Intraday 1m FX requires paid tier upstream; blocked in FREE_ONLY.';
    const apiKey = this.getKey();
    if (!apiKey) {
      return {
        ok: false,
        sourceId: this.sourceId,
        sourceName: this.name,
        actualTimeframe: '1d',
        supportsOneMinute: false,
        candles: [],
        status: 'Setup Required',
        message: 'ALPHA_VANTAGE_API_KEY is not configured in server secrets.',
        disclaimer,
      };
    }

    const pair = splitFxSymbol(req.symbol);
    if (!pair) {
      return {
        ok: false,
        sourceId: this.sourceId,
        sourceName: this.name,
        actualTimeframe: '1d',
        supportsOneMinute: false,
        candles: [],
        status: 'Disconnected',
        message: `Invalid FX symbol "${req.symbol}".`,
        disclaimer,
      };
    }

    try {
      const url = `https://www.alphavantage.co/query?function=FX_DAILY&from_symbol=${encodeURIComponent(
        pair.base
      )}&to_symbol=${encodeURIComponent(pair.quote)}&outputsize=compact&apikey=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
      const data = (await res.json()) as Record<string, unknown>;

      if (data.Note || data.Information) {
        return {
          ok: false,
          sourceId: this.sourceId,
          sourceName: this.name,
          actualTimeframe: '1d',
          supportsOneMinute: false,
          candles: [],
          status: 'Rate Limited',
          rateLimited: true,
          message: String(data.Note || data.Information),
          disclaimer,
        };
      }

      const series = data['Time Series FX (Daily)'] as
        | Record<string, { '1. open': string; '2. high': string; '3. low': string; '4. close': string }>
        | undefined;

      if (!series) {
        return {
          ok: false,
          sourceId: this.sourceId,
          sourceName: this.name,
          actualTimeframe: '1d',
          supportsOneMinute: false,
          candles: [],
          status: 'Degraded',
          message: String(data['Error Message'] || 'Unexpected Alpha Vantage response format.'),
          disclaimer,
        };
      }

      const importTimestamp = new Date().toISOString();
      const candles: Array<Omit<MarketCandle, 'id' | 'datasetId'>> = [];
      for (const [dateStr, row] of Object.entries(series)) {
        const norm = normalizeTimestampToUtcBoundary(`${dateStr}T00:00:00Z`, '1d', 0);
        if (!norm) continue;
        const open = Number(row['1. open']);
        const high = Number(row['2. high']);
        const low = Number(row['3. low']);
        const close = Number(row['4. close']);
        if (!validateOhlcValues({ open, high, low, close, volume: null }).valid) continue;
        candles.push({
          symbol: `${pair.base}/${pair.quote}`,
          timeframe: '1d',
          open,
          high,
          low,
          close,
          volume: null,
          candleStartTs: norm.startTs,
          candleCloseTs: norm.closeTs,
          sourceId: this.sourceId,
          importTimestamp,
        });
      }

      candles.sort((a, b) => a.candleStartTs.localeCompare(b.candleStartTs));

      return {
        ok: true,
        sourceId: this.sourceId,
        sourceName: this.name,
        actualTimeframe: '1d',
        supportsOneMinute: false,
        candles,
        status: 'Connected',
        message: `Fetched ${candles.length} daily FX candles from Alpha Vantage.`,
        disclaimer,
      };
    } catch (err) {
      return {
        ok: false,
        sourceId: this.sourceId,
        sourceName: this.name,
        actualTimeframe: '1d',
        supportsOneMinute: false,
        candles: [],
        status: 'Disconnected',
        message: `Alpha Vantage network error: ${err instanceof Error ? err.message : String(err)}`,
        disclaimer,
      };
    }
  }
}

export class MarketDataProviderRegistry {
  private adapters = new Map<string, MarketDataAdapter>();

  constructor() {
    this.register(new FrankfurterEcbAdapter());
    this.register(new TwelveDataFreeAdapter());
    this.register(new AlphaVantageFreeAdapter());
  }

  register(adapter: MarketDataAdapter) {
    this.adapters.set(adapter.sourceId, adapter);
  }

  get(sourceId: string): MarketDataAdapter | null {
    return this.adapters.get(sourceId) ?? null;
  }

  list(): MarketDataAdapter[] {
    return Array.from(this.adapters.values());
  }
}

export const marketDataRegistry = new MarketDataProviderRegistry();
