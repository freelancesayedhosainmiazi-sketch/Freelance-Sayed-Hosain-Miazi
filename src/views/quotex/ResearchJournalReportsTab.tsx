import React, { useCallback, useEffect, useState } from 'react';
import { BookOpen, Download, FileText, Plus, Search, Trash2 } from 'lucide-react';
import { jsPDF } from 'jspdf';
import { apiRequest, getAuthToken } from '../../lib/api';
import type {
  ImageAnalysisRecord,
  ResearchJournalEntry,
  ResearchReportRecord,
} from '../../lib/quotexTypes';

interface ResearchJournalReportsTabProps {
  pendingJournalDraft: ImageAnalysisRecord | null;
  onClearDraft: () => void;
  onDataMutated: () => void;
}

export const ResearchJournalReportsTab: React.FC<ResearchJournalReportsTabProps> = ({
  pendingJournalDraft,
  onClearDraft,
  onDataMutated,
}) => {
  const [entries, setEntries] = useState<ResearchJournalEntry[]>([]);
  const [reports, setReports] = useState<ResearchReportRecord[]>([]);
  const [search, setSearch] = useState('');

  // Journal form
  const [jTitle, setJTitle] = useState('');
  const [jSymbol, setJSymbol] = useState('EUR/USD');
  const [jTimeframe, setJTimeframe] = useState('1m');
  const [jTags, setJTags] = useState('');
  const [jNotes, setJNotes] = useState('');
  const [linkedImageId, setLinkedImageId] = useState<string | null>(null);
  const [savingJournal, setSavingJournal] = useState(false);

  // Report generator form
  const [rTitle, setRTitle] = useState('');
  const [rSymbol, setRSymbol] = useState('EUR/USD');
  const [rTimeframe, setRTimeframe] = useState('1m');
  const [generatingReport, setGeneratingReport] = useState(false);

  useEffect(() => {
    if (pendingJournalDraft) {
      setJTitle(`Visual Study: ${pendingJournalDraft.title}`);
      setJSymbol(pendingJournalDraft.symbolHint || 'EUR/USD');
      setJTimeframe(pendingJournalDraft.timeframeHint || '1m');
      setJNotes(
        `${pendingJournalDraft.educationalSummary}\n\nLimitations: ${pendingJournalDraft.limitationsNote}`
      );
      setJTags('chart-vision, educational');
      setLinkedImageId(pendingJournalDraft.id);
      onClearDraft();
    }
  }, [pendingJournalDraft, onClearDraft]);

  const loadAll = useCallback(async () => {
    try {
      const qs = search.trim() ? `?q=${encodeURIComponent(search.trim())}` : '';
      const [jRes, rRes] = await Promise.all([
        apiRequest<{ entries: ResearchJournalEntry[] }>(`/api/quotex/journal${qs}`),
        apiRequest<{ reports: ResearchReportRecord[] }>('/api/quotex/reports'),
      ]);
      setEntries(jRes.entries);
      setReports(rRes.reports);
    } catch {
      // ignore
    }
  }, [search]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveJournal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!jTitle.trim() || !jNotes.trim()) return;
    setSavingJournal(true);
    try {
      await apiRequest('/api/quotex/journal', {
        method: 'POST',
        body: {
          title: jTitle,
          symbol: jSymbol,
          timeframe: jTimeframe,
          notes: jNotes,
          tags: jTags
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
          linkedImageId,
        },
      });
      setJTitle('');
      setJNotes('');
      setJTags('');
      setLinkedImageId(null);
      await loadAll();
      onDataMutated();
    } finally {
      setSavingJournal(false);
    }
  };

  const handleDeleteJournal = async (id: string) => {
    await apiRequest(`/api/quotex/journal/${id}`, { method: 'DELETE' });
    await loadAll();
  };

  const handleGenerateReport = async () => {
    setGeneratingReport(true);
    try {
      await apiRequest('/api/quotex/reports', {
        method: 'POST',
        body: {
          title: rTitle || `${rSymbol} (${rTimeframe}) Educational Research Report`,
          symbol: rSymbol,
          timeframe: rTimeframe,
        },
      });
      setRTitle('');
      await loadAll();
      onDataMutated();
    } finally {
      setGeneratingReport(false);
    }
  };

  const handleDownloadPdf = (report: ResearchReportRecord) => {
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    const p = report.reportPayload;
    let y = 48;
    const maxW = 500;

    const addLine = (text: string, size = 10, bold = false) => {
      doc.setFont('helvetica', bold ? 'bold' : 'normal');
      doc.setFontSize(size);
      const lines = doc.splitTextToSize(text, maxW) as string[];
      for (const ln of lines) {
        if (y > 770) {
          doc.addPage();
          y = 48;
        }
        doc.text(ln, 48, y);
        y += size + 4;
      }
      y += 4;
    };

    addLine(report.title, 15, true);
    addLine(`Generated (UTC): ${p.generatedAt} | Pair: ${p.symbol} | Timeframe: ${p.timeframe}`, 10);
    addLine(
      `Data Source: ${p.dataSourceName} | Sample Size: ${p.sampleSize} | Quality: ${p.dataQualityStatus} | Sync: ${p.syncStatus}`,
      10
    );
    addLine('Indicator Snapshot', 12, true);
    addLine(JSON.stringify(p.indicatorSnapshot), 9);

    if (p.patternFindings.length > 0) {
      addLine('Historical Pattern Findings', 12, true);
      for (const pat of p.patternFindings) {
        addLine(
          `- ${String(pat.patternName)}: occurrences=${String(pat.occurrencesTotal)}, +1Up=${String(
            pat.horizon1UpRate ?? 'N/A'
          )}%, +3Up=${String(pat.horizon3UpRate ?? 'N/A')}%`,
          9.5
        );
      }
    }

    if (p.backtestSummary) {
      addLine('Latest Out-of-Sample Backtest Summary', 12, true);
      addLine(JSON.stringify(p.backtestSummary), 9.5);
    }

    addLine('AI Educational Explanation', 12, true);
    addLine(p.aiExplanation, 9.5);

    addLine('Uncertainty, Limitations & Educational Disclaimer', 12, true);
    for (const lim of p.uncertaintyAndLimitations) {
      addLine(`* ${lim}`, 9);
    }

    doc.save(`${report.symbol.replace('/', '-')}-${report.id}.pdf`);
  };

  const handleDownloadBackendExport = async (report: ResearchReportRecord, format: 'csv' | 'json') => {
    const token = getAuthToken();
    const res = await fetch(`/api/quotex/reports/${report.id}/export?format=${format}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${report.symbol.replace('/', '-')}-${report.id}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
      {/* Left Column: Research Journal */}
      <div className="space-y-4">
        <form
          onSubmit={handleSaveJournal}
          className="rounded-2xl bg-[#0D1528] border border-slate-800/80 p-4 space-y-3 text-xs"
        >
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-blue-400" />
            <h3 className="text-sm font-semibold text-white">Research Journal</h3>
          </div>

          <input
            type="text"
            value={jTitle}
            onChange={(e) => setJTitle(e.target.value)}
            placeholder="Observation / Study Title"
            required
            className="w-full rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-white"
          />

          <div className="grid grid-cols-3 gap-2">
            <select
              value={jSymbol}
              onChange={(e) => setJSymbol(e.target.value)}
              className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-white"
            >
              {['EUR/USD', 'GBP/USD', 'USD/JPY', 'AUD/USD', 'USD/CAD'].map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
            <input
              type="text"
              value={jTimeframe}
              onChange={(e) => setJTimeframe(e.target.value)}
              placeholder="Timeframe"
              className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-white"
            />
            <input
              type="text"
              value={jTags}
              onChange={(e) => setJTags(e.target.value)}
              placeholder="Tags (comma sep)"
              className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-white"
            />
          </div>

          <textarea
            value={jNotes}
            onChange={(e) => setJNotes(e.target.value)}
            rows={4}
            required
            placeholder="Document chart structure observations, indicator confluence, or synchronization discrepancies…"
            className="w-full rounded-xl bg-slate-900 border border-slate-700 p-2.5 text-white"
          />

          <button
            type="submit"
            disabled={savingJournal}
            className="w-full min-h-[40px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-semibold flex items-center justify-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>{savingJournal ? 'Saving Note…' : 'Save Journal Note'}</span>
          </button>
        </form>

        <div className="rounded-2xl bg-[#0D1528] border border-slate-800/80 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
              Saved Notes ({entries.length})
            </h4>
            <div className="relative w-48">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search notes…"
                className="w-full rounded-lg bg-slate-900 border border-slate-800 pl-8 pr-2.5 py-1.5 text-xs text-white"
              />
            </div>
          </div>

          <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-1">
            {entries.length === 0 ? (
              <div className="text-xs text-slate-500 py-6 text-center border border-dashed border-slate-800 rounded-xl">
                No journal entries saved yet.
              </div>
            ) : (
              entries.map((entry) => (
                <div key={entry.id} className="rounded-xl bg-[#091020] border border-slate-800 p-3 space-y-1.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-semibold text-white">{entry.title}</div>
                      <div className="text-[10.5px] font-mono text-slate-400">
                        {entry.symbol} · {entry.timeframe} · by {entry.authorName} · {entry.updatedAt.slice(0, 10)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteJournal(entry.id)}
                      className="p-1 rounded text-slate-500 hover:text-rose-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p className="text-slate-300 whitespace-pre-wrap leading-relaxed">{entry.notes}</p>
                  {entry.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-1">
                      {entry.tags.map((t) => (
                        <span key={t} className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] text-slate-300">
                          #{t}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Right Column: Quantitative Report Generator (PDF / CSV / JSON) */}
      <div className="space-y-4">
        <div className="rounded-2xl bg-[#0D1528] border border-slate-800/80 p-4 space-y-3 text-xs">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-indigo-400" />
            <h3 className="text-sm font-semibold text-white">Research Report Generator (PDF / CSV / JSON)</h3>
          </div>
          <p className="text-slate-400 leading-relaxed">
            Compiles stored candles, indicator values, pattern sample sizes, backtest metrics, AI explanation, and uncertainty disclaimers into an exportable snapshot.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              type="text"
              value={rTitle}
              onChange={(e) => setRTitle(e.target.value)}
              placeholder="Report Title (optional)"
              className="sm:col-span-3 rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-white"
            />
            <select
              value={rSymbol}
              onChange={(e) => setRSymbol(e.target.value)}
              className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-white"
            >
              {['EUR/USD', 'GBP/USD', 'USD/JPY', 'AUD/USD', 'USD/CAD'].map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
            <select
              value={rTimeframe}
              onChange={(e) => setRTimeframe(e.target.value)}
              className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-white"
            >
              <option value="1m">1m</option>
              <option value="5m">5m</option>
              <option value="15m">15m</option>
              <option value="1h">1h</option>
              <option value="1d">1d</option>
            </select>
            <button
              type="button"
              disabled={generatingReport}
              onClick={() => void handleGenerateReport()}
              className="rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold py-2 px-3"
            >
              {generatingReport ? 'Compiling…' : 'Generate Snapshot'}
            </button>
          </div>
        </div>

        <div className="rounded-2xl bg-[#0D1528] border border-slate-800/80 p-4 space-y-3">
          <h4 className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
            Generated Research Reports ({reports.length})
          </h4>
          <div className="space-y-2.5 max-h-[430px] overflow-y-auto pr-1">
            {reports.length === 0 ? (
              <div className="text-xs text-slate-500 py-8 text-center border border-dashed border-slate-800 rounded-xl">
                No reports generated yet.
              </div>
            ) : (
              reports.map((rep) => (
                <div key={rep.id} className="rounded-xl bg-[#091020] border border-slate-800 p-3 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-white">{rep.title}</div>
                      <div className="text-[10.5px] font-mono text-slate-400">
                        {rep.symbol} · {rep.timeframe} · N={rep.sampleSize} · Quality={rep.dataQualityStatus}
                      </div>
                    </div>
                    <span className="text-[10.5px] font-mono text-slate-500">{rep.createdAt.slice(0, 10)}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => handleDownloadPdf(rep)}
                      className="px-2.5 py-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/30 text-rose-200 flex items-center gap-1"
                    >
                      <Download className="w-3 h-3" />
                      <span>PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDownloadBackendExport(rep, 'csv')}
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 text-emerald-200 flex items-center gap-1"
                    >
                      <Download className="w-3 h-3" />
                      <span>CSV</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDownloadBackendExport(rep, 'json')}
                      className="px-2.5 py-1.5 rounded-lg bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/30 text-blue-200 flex items-center gap-1"
                    >
                      <Download className="w-3 h-3" />
                      <span>JSON</span>
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
