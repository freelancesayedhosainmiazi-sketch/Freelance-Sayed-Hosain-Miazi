import React, { useCallback, useEffect, useState } from 'react';
import { Eye, Image as ImageIcon, Layers, Trash2, Upload } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import type { HistoryMessageRecord } from '../../lib/historyTypes';
import type { ImageAnalysisRecord } from '../../lib/quotexTypes';

interface ChartVisionStudioTabProps {
  selectedModel: string;
  initialConversationId?: string | null;
  restoredMessages?: HistoryMessageRecord[];
  restoredAnalysisId?: string | null;
  onSaveToJournal: (img: ImageAnalysisRecord) => void;
  onDataMutated: () => void;
}

export const ChartVisionStudioTab: React.FC<ChartVisionStudioTabProps> = ({
  selectedModel,
  initialConversationId,
  restoredMessages,
  restoredAnalysisId,
  onSaveToJournal,
  onDataMutated,
}) => {
  const [analyses, setAnalyses] = useState<ImageAnalysisRecord[]>([]);
  const [active, setActive] = useState<ImageAnalysisRecord | null>(null);
  const [conversationId, setConversationId] = useState<string | null>(
    initialConversationId || null
  );

  const [title, setTitle] = useState('');
  const [symbolHint, setSymbolHint] = useState('EUR/USD');
  const [timeframeHint, setTimeframeHint] = useState('1m');
  const [question, setQuestion] = useState(
    'Identify clearly visible chart structure, indicator readings, support/resistance areas, and any limitations.'
  );
  const [primaryImage, setPrimaryImage] = useState<string>('');
  const [compareImage, setCompareImage] = useState<string>('');
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    try {
      const res = await apiRequest<{ images: ImageAnalysisRecord[] }>('/api/quotex/images');
      setAnalyses(res.images);
      if (restoredAnalysisId) {
        const matched = res.images.find((i) => i.id === restoredAnalysisId);
        if (matched) {
          setActive(matched);
          return;
        }
      }
      if (!active && res.images.length > 0) setActive(res.images[0]);
    } catch {
      // ignore
    }
  }, [active, restoredAnalysisId]);

  useEffect(() => {
    setConversationId(initialConversationId || null);
  }, [initialConversationId]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const readImageFile = (file: File, setter: (v: string) => void) => {
    const validTypes = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];
    if (!validTypes.includes(file.type.toLowerCase())) {
      setError('Unsupported file format. Please upload PNG, JPG, JPEG, or WEBP chart screenshots.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Screenshot exceeds maximum 5 MB file limit.');
      return;
    }
    setError(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setter(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!primaryImage) return;
    setAnalyzing(true);
    setError(null);
    try {
      const res = await apiRequest<{
        analysis: ImageAnalysisRecord;
        conversationId?: string;
      }>('/api/quotex/images/analyze', {
        method: 'POST',
        body: {
          title: title || `${symbolHint} ${timeframeHint} Screenshot Study`,
          symbolHint,
          timeframeHint,
          question,
          imageDataUrl: primaryImage,
          comparisonImageDataUrl: compareImage || undefined,
          model: selectedModel,
          conversationId: conversationId || undefined,
        },
      });
      if (res.conversationId) setConversationId(res.conversationId);
      setActive(res.analysis);
      await loadHistory();
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chart screenshot analysis failed.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiRequest(`/api/quotex/images/${id}`, { method: 'DELETE' });
      if (active?.id === id) setActive(null);
      await loadHistory();
    } catch {
      // ignore
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Left: Upload & Question Form */}
      <form
        onSubmit={handleAnalyze}
        className="lg:col-span-5 rounded-2xl bg-[#0D1528] border border-slate-800/80 p-4 space-y-3"
      >
        <div className="flex items-center gap-2">
          <Eye className="w-4 h-4 text-purple-400" />
          <h3 className="text-sm font-semibold text-white">Chart Screenshot Visual Comparison Studio</h3>
        </div>
        <p className="text-xs text-slate-400 leading-relaxed">
          Upload a Quotex or FX chart screenshot (PNG/JPG/WEBP) for strict 3-tier educational inspection: Clearly Visible, Inferred Context, and Cannot Be Verified.
        </p>

        {error && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-2.5 text-xs text-rose-200">
            {error}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2.5 text-xs">
          <input
            type="text"
            value={symbolHint}
            onChange={(e) => setSymbolHint(e.target.value)}
            placeholder="Pair Hint (e.g. EUR/USD)"
            className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-white"
          />
          <input
            type="text"
            value={timeframeHint}
            onChange={(e) => setTimeframeHint(e.target.value)}
            placeholder="Timeframe (e.g. 1m)"
            className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-white"
          />
        </div>

        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Analysis Title (optional)"
          className="w-full rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
        />

        {/* Primary Screenshot Upload */}
        <div className="rounded-xl border border-dashed border-slate-700 bg-[#080D1B] p-3 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-300 font-medium flex items-center gap-1.5">
              <Upload className="w-3.5 h-3.5 text-blue-400" /> Primary Chart Screenshot
            </span>
            {primaryImage && (
              <button
                type="button"
                onClick={() => setPrimaryImage('')}
                className="text-rose-400 hover:text-rose-300 text-[11px]"
              >
                Remove
              </button>
            )}
          </div>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => e.target.files?.[0] && readImageFile(e.target.files[0], setPrimaryImage)}
            className="block w-full text-xs text-slate-400 file:mr-3 file:py-1 file:px-2.5 file:rounded-lg file:border-0 file:bg-slate-800 file:text-slate-200"
          />
          {primaryImage && (
            <img src={primaryImage} alt="Primary chart preview" className="w-full max-h-44 object-contain rounded-lg border border-slate-800" />
          )}
        </div>

        {/* Optional Second Comparison Screenshot */}
        <div className="rounded-xl border border-dashed border-slate-800 bg-[#080D1B] p-3 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-400 font-medium flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-indigo-400" /> Optional Comparison Screenshot
            </span>
            {compareImage && (
              <button
                type="button"
                onClick={() => setCompareImage('')}
                className="text-rose-400 hover:text-rose-300 text-[11px]"
              >
                Remove
              </button>
            )}
          </div>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => e.target.files?.[0] && readImageFile(e.target.files[0], setCompareImage)}
            className="block w-full text-xs text-slate-400 file:mr-3 file:py-1 file:px-2.5 file:rounded-lg file:border-0 file:bg-slate-800 file:text-slate-200"
          />
          {compareImage && (
            <img src={compareImage} alt="Comparison chart preview" className="w-full max-h-36 object-contain rounded-lg border border-slate-800" />
          )}
        </div>

        <textarea
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          rows={3}
          className="w-full rounded-xl bg-slate-900 border border-slate-700 p-2.5 text-xs text-white"
          placeholder="Ask an educational question about this chart screenshot…"
        />

        <button
          type="submit"
          disabled={analyzing || !primaryImage}
          className="w-full min-h-[42px] rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 disabled:opacity-50 text-xs font-semibold text-white"
        >
          {analyzing ? 'Analyzing Chart with Free Vision AI…' : 'Analyze Screenshot (Educational)'}
        </button>
      </form>

      {/* Right: 3-Tier Structured Output + Saved Visual History */}
      <div className="lg:col-span-7 space-y-4">
        {active ? (
          <div className="rounded-2xl bg-[#0D1528] border border-slate-800/80 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-sm font-bold text-white">{active.title}</h3>
                <div className="text-[11px] font-mono text-slate-400">
                  {active.symbolHint} · {active.timeframeHint} · Model: {active.modelUsed}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onSaveToJournal(active)}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40 text-xs text-indigo-200"
                >
                  Save to Research Journal
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete(active.id)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            <img
              src={active.imageDataUrl}
              alt={active.title}
              className="w-full max-h-60 object-contain rounded-xl bg-[#070B14] border border-slate-800"
            />

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div className="rounded-xl bg-emerald-500/5 border border-emerald-500/25 p-3 space-y-1.5">
                <div className="font-semibold text-emerald-300">1. Clearly Visible</div>
                <ul className="space-y-1 text-slate-300">
                  {active.visibleElements.map((item, idx) => (
                    <li key={idx}>• {item}</li>
                  ))}
                </ul>
              </div>

              <div className="rounded-xl bg-blue-500/5 border border-blue-500/25 p-3 space-y-1.5">
                <div className="font-semibold text-blue-300">2. Inferred Context</div>
                <ul className="space-y-1 text-slate-300">
                  {active.inferredContext.map((item, idx) => (
                    <li key={idx}>• {item}</li>
                  ))}
                </ul>
              </div>

              <div className="rounded-xl bg-amber-500/5 border border-amber-500/25 p-3 space-y-1.5">
                <div className="font-semibold text-amber-300">3. Cannot Be Verified</div>
                <ul className="space-y-1 text-slate-300">
                  {active.unverifiedOrMissing.map((item, idx) => (
                    <li key={idx}>• {item}</li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="rounded-xl bg-[#091020] border border-slate-800 p-3 text-xs space-y-2">
              <div className="font-semibold text-white">Educational Summary</div>
              <p className="text-slate-300 leading-relaxed">{active.educationalSummary}</p>
              <div className="text-[11px] text-amber-300/90 border-t border-slate-800 pt-2">
                {active.limitationsNote}
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-2xl bg-[#0D1528] border border-slate-800/80 p-10 text-center text-xs text-slate-500">
            <ImageIcon className="w-8 h-8 mx-auto mb-2 text-slate-600" />
            Upload a chart screenshot to inspect visible structure, indicators, and visual discrepancies.
          </div>
        )}

        {restoredMessages && restoredMessages.length > 0 && (
          <div className="rounded-2xl bg-[#0D1528] border border-indigo-500/30 p-3.5 space-y-1.5 text-xs">
            <div className="text-[11px] font-semibold text-indigo-300">
              Restored Vision Thread ({restoredMessages.length} turns)
            </div>
            {restoredMessages.slice(-4).map((m) => (
              <div key={m.id} className="text-slate-300">
                <span className="font-mono text-[10px] uppercase text-slate-500 mr-1.5">
                  {m.role}:
                </span>
                <span>{m.content.slice(0, 240)}{m.content.length > 240 ? '…' : ''}</span>
              </div>
            ))}
          </div>
        )}

        {/* Saved Visual History */}
        <div className="rounded-2xl bg-[#0D1528] border border-slate-800/80 p-4 space-y-2.5">
          <h4 className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
            Saved Chart Screenshot Analyses ({analyses.length})
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-56 overflow-y-auto">
            {analyses.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => setActive(a)}
                className={`text-left flex items-center gap-2.5 p-2 rounded-xl border transition-colors ${
                  active?.id === a.id
                    ? 'bg-[#101C36] border-blue-500/60'
                    : 'bg-[#091020] border-slate-800 hover:border-slate-700'
                }`}
              >
                <img src={a.imageDataUrl} alt={a.title} className="w-12 h-10 object-cover rounded-lg shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-medium text-white truncate">{a.title}</div>
                  <div className="text-[10.5px] font-mono text-slate-400">
                    {a.symbolHint} · {a.createdAt.slice(0, 10)}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
