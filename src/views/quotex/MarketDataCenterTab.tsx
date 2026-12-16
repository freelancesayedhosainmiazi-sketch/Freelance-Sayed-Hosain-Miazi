import React, { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, CloudDownload, Database, Trash2, Upload } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import type { DatasetRecord, MarketCandle, MarketDataSource } from '../../lib/quotexTypes';

interface MarketDataCenterTabProps {
  onDataMutated: () => void;
}

export const MarketDataCenterTab: React.FC<MarketDataCenterTabProps> = ({ onDataMutated }) => {
  const [datasets, setDatasets] = useState<DatasetRecord[]>([]);
  const [sources, setSources] = useState<MarketDataSource[]>([]);
  const [candles, setCandles] = useState<MarketCandle[]>([]);
  const [totalCandles, setTotalCandles] = useState(0);
  const [pageOffset, setPageOffset] = useState(0);
  const [filterDatasetId, setFilterDatasetId] = useState<string>('');
  const pageLimit = 40;

  // CSV Upload Form
  const [csvName, setCsvName] = useState('');
  const [csvSymbol, setCsvSymbol] = useState('EUR/USD');
  const [csvTimeframe, setCsvTimeframe] = useState('1m');
  const [tzOffsetMins, setTzOffsetMins] = useState(0);
  const [csvText, setCsvText] = useState('');
  const [importing, setImporting] = useState(false);
  const [importStatus, setImportStatus] = useState<{ ok: boolean; msg: string } | null>(null);

  // Authorized API Pull Form
  const [apiSourceId, setApiSourceId] = useState('src-frankfurter-ecb');
  const [apiSymbol, setApiSymbol] = useState('EUR/USD');
  const [apiTimeframe, setApiTimeframe] = useState('1m');
  const [fetchingApi, setFetchingApi] = useState(false);

  const loadCenter = useCallback(async () => {
    try {
      const dsRes = await apiRequest<{ datasets: DatasetRecord[]; sources: MarketDataSource[] }>(
        '/api/quotex/datasets'
      );
      setDatasets(dsRes.datasets);
      setSources(dsRes.sources);

      const qs = new URLSearchParams({
        limit: String(pageLimit),
        offset: String(pageOffset),
        order: 'DESC',
      });
      if (filterDatasetId) qs.set('datasetId', filterDatasetId);
      const candleRes = await apiRequest<{ candles: MarketCandle[]; total: number }>(
        `/api/quotex/candles?${qs.toString()}`
      );
      setCandles(candleRes.candles);
      setTotalCandles(candleRes.total);
    } catch {
      // ignore error
    }
  }, [filterDatasetId, pageOffset]);

  useEffect(() => {
    void loadCenter();
  }, [loadCenter]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!csvName) setCsvName(file.name.replace(/\.csv$/i, ''));
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setCsvText(reader.result);
    };
    reader.readAsText(file);
  };

  const handleImportCsv = async (e: React.FormEvent) => {
    e.preventDefault();
    setImporting(true);
    setImportStatus(null);
    try {
      const res = await apiRequest<{
        dataset: DatasetRecord;
        summary: {
          inserted: number;
          duplicatesSkipped: number;
          rejectedCount: number;
          missingCandlesCount: number;
        };
      }>('/api/quotex/datasets/import-csv', {
        method: 'POST',
        body: {
          name: csvName || `${csvSymbol} ${csvTimeframe} CSV`,
          symbol: csvSymbol,
          timeframe: csvTimeframe,
          timezoneOriginal: tzOffsetMins === 0 ? 'UTC' : `UTC${tzOffsetMins >= 0 ? '+' : ''}${tzOffsetMins / 60}`,
          timezoneOffsetMinutes: tzOffsetMins,
          csvText,
        },
      });
      setImportStatus({
        ok: true,
        msg: `Imported ${res.summary.inserted} candles (${res.summary.duplicatesSkipped} duplicates skipped, ${res.summary.rejectedCount} invalid OHLC rows rejected, ${res.summary.missingCandlesCount} missing intervals detected).`,
      });
      setCsvText('');
      setCsvName('');
      await loadCenter();
      onDataMutated();
    } catch (err) {
      setImportStatus({
        ok: false,
        msg: err instanceof Error ? err.message : 'CSV import failed.',
      });
    } finally {
      setImporting(false);
    }
  };

  const handleFetchProvider = async () => {
    setFetchingApi(true);
    setImportStatus(null);
    try {
      const res = await apiRequest<{ message: string; inserted: number; duplicates: number }>(
        '/api/quotex/datasets/fetch-provider',
        {
          method: 'POST',
          body: {
            sourceId: apiSourceId,
            symbol: apiSymbol,
            timeframe: apiTimeframe,
            outputSize: 60,
          },
        }
      );
      setImportStatus({
        ok: true,
        msg: `${res.message} (+${res.inserted} stored, ${res.duplicates} duplicates skipped).`,
      });
      await loadCenter();
      onDataMutated();
    } catch (err) {
      setImportStatus({
        ok: false,
        msg: err instanceof Error ? err.message : 'Market feed fetch failed.',
      });
    } finally {
      setFetchingApi(false);
    }
  };

  const handleDeleteDataset = async (id: string) => {
    try {
      await apiRequest(`/api/quotex/datasets/${id}`, { method: 'DELETE' });
      if (filterDatasetId === id) setFilterDatasetId('');
      await loadCenter();
      onDataMutated();
    } catch (err) {
      setImportStatus({
        ok: false,
        msg: err instanceof Error ? err.message : 'Unable to delete dataset.',
      });
    }
  };

  return (
    <div className="space-y-5">
      {importStatus && (
        <div
          className={`rounded-2xl p-3.5 text-xs border ${
            importStatus.ok
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
          }`}
        >
          {importStatus.msg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* CSV Historical Importer */}
        <form
          onSubmit={handleImportCsv}
          className="rounded-2xl bg-[#0D1528] border border-slate-800/80 p-4 space-y-3"
        >
          <div className="flex items-center gap-2">
            <Upload className="w-4 h-4 text-blue-400" />
            <h3 className="text-sm font-semibold text-white">Historical OHLC CSV Import (UTC Normalized)</h3>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Upload CSV with columns <code className="text-slate-200">timestamp,open,high,low,close[,volume]</code>. Enforces OHLC validation, UTC alignment, and duplicate protection.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <input
              type="text"
              value={csvName}
              onChange={(e) => setCsvName(e.target.value)}
              placeholder="Dataset label (optional)"
              className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-white"
            />
            <select
              value={csvSymbol}
              onChange={(e) => setCsvSymbol(e.target.value)}
              className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-white"
            >
              {['EUR/USD', 'GBP/USD', 'USD/JPY', 'AUD/USD', 'USD/CAD'].map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
            <select
              value={csvTimeframe}
              onChange={(e) => setCsvTimeframe(e.target.value)}
              className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-white"
            >
              <option value="1m">1m (One-Minute UTC)</option>
              <option value="5m">5m</option>
              <option value="15m">15m</option>
              <option value="1h">1h</option>
              <option value="1d">1d</option>
            </select>
            <select
              value={tzOffsetMins}
              onChange={(e) => setTzOffsetMins(Number(e.target.value))}
              className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-white"
            >
              <option value={0}>Source Timezone: UTC (00:00)</option>
              <option value={360}>Asia/Dhaka (UTC+06:00)</option>
              <option value={330}>Asia/Kolkata (UTC+05:30)</option>
              <option value={-240}>America/New_York EDT (UTC-04:00)</option>
              <option value={-300}>America/New_York EST (UTC-05:00)</option>
              <option value={60}>Europe/London BST (UTC+01:00)</option>
            </select>
          </div>

          <input
            type="file"
            accept=".csv,text/csv"
            onChange={handleFileUpload}
            className="block w-full text-xs text-slate-300 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-slate-800 file:text-slate-200 hover:file:bg-slate-700"
          />

          <textarea
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            rows={4}
            placeholder={`timestamp,open,high,low,close,volume\n2026-12-15T10:00:00Z,1.08420,1.08455,1.08410,1.08448,120`}
            className="w-full rounded-xl bg-[#070B14] border border-slate-800 p-2.5 text-xs font-mono text-slate-200"
          />

          <button
            type="submit"
            disabled={importing || !csvText.trim()}
            className="w-full min-h-[40px] rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-semibold text-white"
          >
            {importing ? 'Validating & Importing…' : 'Validate & Import OHLC Dataset'}
          </button>
        </form>

        {/* Authorized Free Market Data Feed Adapter Pull */}
        <div className="rounded-2xl bg-[#0D1528] border border-slate-800/80 p-4 space-y-3 flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <CloudDownload className="w-4 h-4 text-indigo-400" />
              <h3 className="text-sm font-semibold text-white">Authorized Free Market Data Pull</h3>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Fetch external reference rates strictly via authorized free adapters. Quotex scraping or credential requests are strictly prohibited.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
              <select
                value={apiSourceId}
                onChange={(e) => setApiSourceId(e.target.value)}
                className="sm:col-span-3 rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-white"
              >
                {sources
                  .filter((s) => s.providerType !== 'csv_import')
                  .map((s) => (
                    <option key={s.id} value={s.id} disabled={s.billingTier === 'paid'}>
                      {s.name} — {s.billingTier === 'paid' ? 'Blocked (Paid)' : s.supportsOneMinute ? '1m Reference' : 'Daily Reference'}
                    </option>
                  ))}
              </select>
              <select
                value={apiSymbol}
                onChange={(e) => setApiSymbol(e.target.value)}
                className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-white"
              >
                {['EUR/USD', 'GBP/USD', 'USD/JPY', 'AUD/USD', 'USD/CAD'].map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
              <select
                value={apiTimeframe}
                onChange={(e) => setApiTimeframe(e.target.value)}
                className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-white"
              >
                <option value="1m">1m (If Supported)</option>
                <option value="1d">1d (Daily ECB)</option>
              </select>
              <button
                type="button"
                disabled={fetchingApi}
                onClick={() => void handleFetchProvider()}
                className="rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-semibold text-white px-3 py-2"
              >
                {fetchingApi ? 'Fetching…' : 'Pull Reference Data'}
              </button>
            </div>

            <div className="space-y-2 pt-2">
              {sources.map((src) => (
                <div
                  key={src.id}
                  className="rounded-xl bg-[#091020] border border-slate-800/80 p-2.5 text-[11px] space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-200">{src.name}</span>
                    <span
                      className={`font-mono ${
                        src.billingTier === 'paid'
                          ? 'text-rose-400'
                          : src.apiKeyConfigured
                            ? 'text-emerald-400'
                            : 'text-amber-400'
                      }`}
                    >
                      {src.billingTier === 'paid' ? 'Blocked' : src.status}
                    </span>
                  </div>
                  <div className="text-slate-400 leading-relaxed">{src.disclaimer}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Saved Datasets Table */}
      <div className="rounded-2xl bg-[#0D1528] border border-slate-800/80 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-cyan-400" />
            <h3 className="text-sm font-semibold text-white">Stored Research Datasets ({datasets.length})</h3>
          </div>
          {filterDatasetId && (
            <button
              type="button"
              onClick={() => {
                setFilterDatasetId('');
                setPageOffset(0);
              }}
              className="text-xs text-blue-400 hover:text-blue-300"
            >
              Show All Candles
            </button>
          )}
        </div>

        {datasets.length === 0 ? (
          <div className="text-xs text-slate-500 py-6 text-center border border-dashed border-slate-800 rounded-xl">
            No imported or pulled datasets stored yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 pr-3">Dataset</th>
                  <th className="py-2 pr-3">Pair / TF</th>
                  <th className="py-2 pr-3">Source</th>
                  <th className="py-2 pr-3">Candles</th>
                  <th className="py-2 pr-3">Missing Gaps</th>
                  <th className="py-2 pr-3">Quality</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
                {datasets.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-900/40">
                    <td className="py-2.5 pr-3 font-sans font-medium text-white">
                      <button
                        type="button"
                        onClick={() => {
                          setFilterDatasetId(d.id);
                          setPageOffset(0);
                        }}
                        className="text-left hover:text-blue-300"
                      >
                        {d.name}
                      </button>
                    </td>
                    <td className="py-2.5 pr-3 text-slate-300">{d.symbol} · {d.timeframe}</td>
                    <td className="py-2.5 pr-3 font-sans text-slate-400">{d.sourceName}</td>
                    <td className="py-2.5 pr-3 text-slate-200">{d.candleCount}</td>
                    <td className="py-2.5 pr-3 text-amber-300">{d.missingCandlesCount}</td>
                    <td className="py-2.5 pr-3 font-sans">{d.qualityStatus}</td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => void handleDeleteDataset(d.id)}
                        aria-label={`Delete ${d.name}`}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Paginated Candle Records Table */}
      <div className="rounded-2xl bg-[#0D1528] border border-slate-800/80 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-white">
            Stored OHLC Candle Inspector ({totalCandles} total)
          </h3>
          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              disabled={pageOffset === 0}
              onClick={() => setPageOffset((o) => Math.max(0, o - pageLimit))}
              className="p-1.5 rounded-lg bg-slate-800 disabled:opacity-40 text-slate-200"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="font-mono text-slate-400 tabular-nums">
              {totalCandles === 0 ? '0' : `${pageOffset + 1}–${Math.min(totalCandles, pageOffset + pageLimit)}`} / {totalCandles}
            </span>
            <button
              type="button"
              disabled={pageOffset + pageLimit >= totalCandles}
              onClick={() => setPageOffset((o) => o + pageLimit)}
              className="p-1.5 rounded-lg bg-slate-800 disabled:opacity-40 text-slate-200"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse font-mono tabular-nums">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 font-sans">
                <th className="py-2 pr-3">Symbol</th>
                <th className="py-2 pr-3">TF</th>
                <th className="py-2 pr-3">Candle Start (UTC)</th>
                <th className="py-2 pr-3">Open</th>
                <th className="py-2 pr-3">High</th>
                <th className="py-2 pr-3">Low</th>
                <th className="py-2 pr-3">Close</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {candles.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-slate-500 font-sans">
                    No stored candles match the active filter.
                  </td>
                </tr>
              ) : (
                candles.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-900/40">
                    <td className="py-2 pr-3 text-white">{c.symbol}</td>
                    <td className="py-2 pr-3 text-slate-400">{c.timeframe}</td>
                    <td className="py-2 pr-3 text-slate-300">{c.candleStartTs.replace('T', ' ').slice(0, 19)}Z</td>
                    <td className="py-2 pr-3 text-slate-200">{c.open}</td>
                    <td className="py-2 pr-3 text-emerald-300">{c.high}</td>
                    <td className="py-2 pr-3 text-rose-300">{c.low}</td>
                    <td className="py-2 pr-3 text-white font-semibold">{c.close}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
