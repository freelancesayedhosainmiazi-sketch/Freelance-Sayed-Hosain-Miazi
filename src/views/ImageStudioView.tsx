import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  Eye,
  Image as ImageIcon,
  Loader2,
  Lock,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { apiRequest, fetchAuthorizedBlobUrl, formatRelativeTime } from '../lib/api';
import type {
  HistoryAttachmentRecord,
  HistoryConversationDetailResponse,
  HistoryMessageRecord,
} from '../lib/historyTypes';
import type { AIModelConfig, AIUsageMode, GeneratedImageItem } from '../lib/types';
import { MarkdownRenderer } from '../components/MarkdownRenderer';

interface ImageStudioViewProps {
  aiUsageMode: AIUsageMode;
  selectedModel: string;
  models: AIModelConfig[];
  initialImageId?: string;
  initialConversationId?: string;
  restoreNonce?: number;
  onDataMutated: () => void;
}

const ASPECT_RATIOS = ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2'];

export const ImageStudioView: React.FC<ImageStudioViewProps> = ({
  aiUsageMode,
  selectedModel,
  models,
  initialImageId,
  initialConversationId,
  restoreNonce,
  onDataMutated,
}) => {
  const isFreeOnly = aiUsageMode === 'FREE_ONLY';
  const [studioTab, setStudioTab] = useState<'analyze' | 'generate'>(
    isFreeOnly ? 'analyze' : 'generate'
  );
  const [conversationId, setConversationId] = useState<string | null>(
    initialConversationId || null
  );
  const [restoredMessages, setRestoredMessages] = useState<HistoryMessageRecord[]>([]);
  const [restoredAttachments, setRestoredAttachments] = useState<HistoryAttachmentRecord[]>([]);
  const [restoredPreviews, setRestoredPreviews] = useState<Record<string, string>>({});

  // Free Image Analysis state
  const [analysisFile, setAnalysisFile] = useState<{
    name: string;
    data: string;
    mimeType: string;
    previewUrl: string;
  } | null>(null);
  const [analysisPrompt, setAnalysisPrompt] = useState(
    'Critique visual hierarchy, color contrast, typography, and agency brand fit. Also craft a reusable image generation prompt.'
  );
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [analysisResult, setAnalysisResult] = useState<{
    analysisMarkdown: string;
    suggestedPrompt: string;
    model: string;
  } | null>(null);
  const [copiedSuggested, setCopiedSuggested] = useState(false);
  const analysisFileRef = useRef<HTMLInputElement>(null);

  // Paid Raster Generation state (blocked in FREE_ONLY)
  const imageModels = models.filter((m) => m.modality === 'image');
  const [selectedImageModel, setSelectedImageModel] = useState(
    imageModels[0]?.id || 'gemini-3.1-flash-lite-image'
  );
  const [prompt, setPrompt] = useState('');
  const [stylePrompt, setStylePrompt] = useState('');
  const [aspectRatio, setAspectRatio] = useState('16:9');
  const [referenceImage, setReferenceImage] = useState<{
    name: string;
    data: string;
    mimeType: string;
    previewUrl: string;
  } | null>(null);
  const [gallery, setGallery] = useState<GeneratedImageItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(initialImageId || null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    apiRequest<{ images: GeneratedImageItem[] }>('/api/images')
      .then((res) => {
        setGallery(res.images);
        if (initialImageId && res.images.some((i) => i.id === initialImageId)) {
          setActiveId(initialImageId);
        } else if (res.images.length > 0 && !activeId) {
          setActiveId(res.images[0].id);
        }
      })
      .catch(() => {});
  }, [initialImageId]);

  useEffect(() => {
    if (!initialConversationId) return;
    let cancelled = false;
    apiRequest<HistoryConversationDetailResponse>(
      `/api/history/conversations/${initialConversationId}?msgLimit=50`
    )
      .then(async (res) => {
        if (cancelled) return;
        setConversationId(res.conversation.id);
        setRestoredMessages(res.messages);
        setRestoredAttachments(res.attachments);

        const targetTab =
          res.conversation.metadata?.studioTab === 'generate' ? 'generate' : 'analyze';
        setStudioTab(targetTab);

        const lastUser = [...res.messages].reverse().find((m) => m.role === 'user');
        const lastAssistant = [...res.messages].reverse().find((m) => m.role === 'assistant');

        if (targetTab === 'analyze') {
          if (lastUser?.content) setAnalysisPrompt(lastUser.content);
          if (lastAssistant) {
            setAnalysisResult({
              analysisMarkdown: lastAssistant.content,
              suggestedPrompt:
                typeof lastAssistant.metadata?.suggestedPrompt === 'string'
                  ? lastAssistant.metadata.suggestedPrompt
                  : '',
              model: lastAssistant.model || selectedModel,
            });
          }
        } else if (lastUser?.content) {
          setPrompt(lastUser.content);
        }

        const urls: Record<string, string> = {};
        for (const att of res.attachments) {
          if (att.fileType.startsWith('image/') && att.available !== false) {
            try {
              urls[att.id] = await fetchAuthorizedBlobUrl(
                `/api/history/attachments/${att.id}/download?inline=1`
              );
            } catch {
              // ignore missing/failed preview
            }
          }
        }
        if (!cancelled) {
          setRestoredPreviews(urls);
        } else {
          Object.values(urls).forEach((u) => URL.revokeObjectURL(u));
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setAnalysisError(
            err instanceof Error ? err.message : 'Failed to restore image session.'
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [initialConversationId, restoreNonce, selectedModel]);

  const activeImage = gallery.find((g) => g.id === activeId) || gallery[0] || null;

  const readUploadedImage = (
    file: File,
    onSuccess: (img: { name: string; data: string; mimeType: string; previewUrl: string }) => void,
    onErr: (msg: string) => void
  ) => {
    if (!file.type.startsWith('image/')) {
      onErr('Please upload a PNG, JPG, or WebP image file.');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      onErr('Image file must be under 4 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
      onSuccess({
        name: file.name,
        data: base64,
        mimeType: file.type,
        previewUrl: dataUrl,
      });
    };
    reader.readAsDataURL(file);
  };

  const handleAnalyzeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!analysisFile || analyzing) return;
    setAnalyzing(true);
    setAnalysisError(null);
    try {
      const res = await apiRequest<{
        conversationId?: string;
        analysisMarkdown: string;
        suggestedPrompt: string;
        model: string;
      }>('/api/images/analyze', {
        method: 'POST',
        body: {
          prompt: analysisPrompt.trim(),
          imageData: analysisFile.data,
          mimeType: analysisFile.mimeType,
          fileName: analysisFile.name,
          model: selectedModel,
          conversationId: conversationId || undefined,
        },
      });
      if (res.conversationId) setConversationId(res.conversationId);
      setAnalysisResult(res);
      onDataMutated();
      window.dispatchEvent(new CustomEvent('osbd-history-updated'));
    } catch (err) {
      setAnalysisError(err instanceof Error ? err.message : 'Image analysis failed.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isFreeOnly) {
      setError(
        'Free integration not configured: Raster image generation requires a paid API tier and is blocked in FREE_ONLY mode.'
      );
      return;
    }
    if (!prompt.trim() || loading) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ image: GeneratedImageItem; conversationId?: string }>(
        '/api/images/generate',
        {
          method: 'POST',
          body: {
            prompt: prompt.trim(),
            stylePrompt: stylePrompt.trim() || undefined,
            aspectRatio,
            model: selectedImageModel,
            conversationId: conversationId || undefined,
            referenceImage: referenceImage
              ? { data: referenceImage.data, mimeType: referenceImage.mimeType }
              : undefined,
          },
        }
      );
      if (res.conversationId) setConversationId(res.conversationId);
      setGallery((prev) => [res.image, ...prev]);
      setActiveId(res.image.id);
      onDataMutated();
      window.dispatchEvent(new CustomEvent('osbd-history-updated'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Image generation failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleDownload = (item: GeneratedImageItem) => {
    const a = document.createElement('a');
    a.href = item.dataUrl;
    a.download = `osbd-image-${item.id}.png`;
    a.click();
  };

  return (
    <div className="space-y-4">
      {/* Studio Mode Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 osbd-panel rounded-2xl p-3 sm:px-4 sm:py-3">
        <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-1.5 p-1 rounded-xl bg-slate-900/90 border border-slate-800 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setStudioTab('analyze')}
            className={`px-3 sm:px-3.5 min-h-[40px] py-1.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center sm:justify-start gap-2 transition-colors ${
              studioTab === 'analyze'
                ? 'bg-emerald-600 text-white'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Eye className="w-3.5 h-3.5 shrink-0" />
            <span>Image Analysis & Prompt Studio (Free)</span>
          </button>
          <button
            type="button"
            onClick={() => setStudioTab('generate')}
            className={`px-3 sm:px-3.5 min-h-[40px] py-1.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center sm:justify-start gap-2 transition-colors ${
              studioTab === 'generate'
                ? 'bg-amber-500 text-slate-950'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            {isFreeOnly ? <Lock className="w-3.5 h-3.5 shrink-0" /> : <Sparkles className="w-3.5 h-3.5 shrink-0" />}
            <span>
              Raster Image Generation {isFreeOnly ? '(Not Configured)' : ''}
            </span>
          </button>
        </div>

        <span className="text-xs font-mono text-slate-400 px-1 sm:px-0 shrink-0">
          Mode: {aiUsageMode}
        </span>
      </div>

      {studioTab === 'analyze' ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          {/* Left: Free Multimodal Image Upload + Prompt */}
          <form onSubmit={handleAnalyzeSubmit} className="xl:col-span-4 osbd-panel rounded-2xl p-5 space-y-4 h-fit">
            <div>
              <h2 className="font-display text-base font-bold text-white">
                Image Analysis & Prompt Studio
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Analyze UI mockups, brand assets, or reference visuals using free-tier{' '}
                <span className="font-mono text-emerald-300">{selectedModel}</span>.
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Upload Image (Max 4 MB)
              </label>
              <input
                ref={analysisFileRef}
                type="file"
                accept="image/*"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    setAnalysisError(null);
                    readUploadedImage(file, setAnalysisFile, setAnalysisError);
                  }
                  e.target.value = '';
                }}
                className="hidden"
              />
              {analysisFile ? (
                <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-700 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <img
                      src={analysisFile.previewUrl}
                      alt="Analysis upload"
                      className="w-11 h-11 rounded-lg object-cover shrink-0"
                    />
                    <span className="text-xs text-slate-200 truncate">{analysisFile.name}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAnalysisFile(null)}
                    className="p-1.5 text-slate-400 hover:text-white"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => analysisFileRef.current?.click()}
                  className="w-full min-h-[88px] py-4 px-3 rounded-xl border border-dashed border-slate-700 hover:border-emerald-500/50 text-xs text-slate-400 hover:text-slate-200 flex flex-col items-center justify-center gap-2 transition-colors"
                >
                  <Upload className="w-4 h-4 text-emerald-400" />
                  <span>Select screenshot, design mockup, or photo</span>
                </button>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Analysis Instructions
              </label>
              <textarea
                rows={4}
                value={analysisPrompt}
                onChange={(e) => setAnalysisPrompt(e.target.value)}
                placeholder="Ask for design critique, accessibility audit, or a reusable prompt…"
                className="w-full rounded-xl bg-[#080D1B] border border-slate-800 focus:border-emerald-500/60 p-3 text-sm text-white placeholder:text-slate-500 focus:outline-none resize-none"
              />
            </div>

            {analysisError && (
              <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs text-rose-200 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span>{analysisError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={!analysisFile || analyzing}
              className="w-full min-h-[44px] py-3 px-4 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-45 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-all"
            >
              {analyzing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Eye className="w-4 h-4" />}
              <span>{analyzing ? 'Analyzing Image…' : 'Analyze Image (Free Tier)'}</span>
            </button>
          </form>

          {/* Right: Visual Critique & Reusable Prompt Output */}
          <section className="xl:col-span-8 osbd-panel rounded-2xl p-5 space-y-4">
            <h3 className="font-display text-sm font-bold text-white">Analysis & Prompt Output</h3>

            {analyzing ? (
              <div className="min-h-[300px] rounded-xl bg-[#070B15] border border-slate-800/90 flex flex-col items-center justify-center gap-2.5 p-6">
                <Loader2 className="w-8 h-8 text-emerald-400 animate-spin" />
                <div className="text-sm font-semibold text-white">Inspecting uploaded image…</div>
                <p className="text-xs text-slate-400">
                  Running free-tier multimodal analysis on {selectedModel}
                </p>
              </div>
            ) : analysisResult ? (
              <div className="space-y-4">
                {(analysisFile || restoredAttachments.length > 0) && (
                  <div className="rounded-xl bg-[#070B15] border border-slate-800 p-3 flex flex-wrap justify-center gap-3">
                    {analysisFile ? (
                      <img
                        src={analysisFile.previewUrl}
                        alt={analysisFile.name}
                        className="max-h-60 rounded-lg object-contain"
                      />
                    ) : (
                      restoredAttachments.map((att) =>
                        restoredPreviews[att.id] ? (
                          <img
                            key={att.id}
                            src={restoredPreviews[att.id]}
                            alt={att.fileName}
                            className="max-h-60 rounded-lg object-contain"
                          />
                        ) : (
                          <div
                            key={att.id}
                            className="text-xs text-amber-300 py-4 px-3"
                          >
                            Image "{att.fileName}" is no longer available on disk.
                          </div>
                        )
                      )
                    )}
                  </div>
                )}

                {restoredMessages.length > 2 && (
                  <div className="text-[11px] text-slate-400">
                    Restored session with {restoredMessages.length} turns
                  </div>
                )}

                <div className="p-4 rounded-xl bg-[#0B1224] border border-slate-800">
                  <MarkdownRenderer content={analysisResult.analysisMarkdown} />
                </div>

                {analysisResult.suggestedPrompt && (
                  <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-emerald-300">
                      Reusable Creative Prompt
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(analysisResult.suggestedPrompt);
                        setCopiedSuggested(true);
                        setTimeout(() => setCopiedSuggested(false), 1800);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-200 inline-flex items-center gap-1.5"
                    >
                      {copiedSuggested ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedSuggested ? 'Copied' : 'Copy Prompt'}</span>
                    </button>
                  </div>
                    <p className="text-xs text-slate-200 font-mono leading-relaxed">
                      {analysisResult.suggestedPrompt}
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <div className="min-h-[300px] rounded-xl bg-[#070B15] border border-slate-800/90 flex flex-col items-center justify-center text-center p-6 space-y-2">
                <ImageIcon className="w-10 h-10 text-slate-700" />
                <div className="text-sm font-semibold text-slate-300">
                  Free Multimodal Image Inspection
                </div>
                <p className="text-xs text-slate-500 max-w-md leading-relaxed">
                  Upload any screenshot, UI design, or creative asset on the left for instant layout critique, accessibility review, and prompt extraction without any paid API calls.
                </p>
              </div>
            )}
          </section>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          {/* Left Generation Settings & Prompt Panel (4 cols) */}
          <form onSubmit={handleGenerate} className="xl:col-span-4 osbd-panel rounded-2xl p-5 space-y-4 h-fit">
            <div>
              <h2 className="font-display text-base font-bold text-white">Raster Image Generation</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Server-side raster image synthesis & visual editing.
              </p>
            </div>

            {isFreeOnly && (
              <div className="p-3.5 rounded-xl bg-amber-500/12 border border-amber-500/35 space-y-1.5 text-xs">
                <div className="font-semibold text-amber-200 flex items-center gap-2">
                  <Lock className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>Free integration not configured</span>
                </div>
                <p className="text-amber-100/80 leading-relaxed">
                  Gemini raster image models (<span className="font-mono">gemini-3.1-flash-lite-image</span>,{' '}
                  <span className="font-mono">gemini-nano-banana-3</span>) require a paid billing tier and are blocked in{' '}
                  <span className="font-mono">FREE_ONLY</span> mode. Use the free Image Analysis & Prompt Studio tab instead.
                </p>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Image Prompt</label>
              <textarea
                rows={4}
                disabled={isFreeOnly}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Describe subject, composition, lighting, materials, and mood…"
                className="w-full rounded-xl bg-[#080D1B] border border-slate-800 focus:border-amber-500/60 p-3 text-sm text-white placeholder:text-slate-500 focus:outline-none resize-none disabled:opacity-50"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Style Direction (Optional)
              </label>
              <input
                type="text"
                disabled={isFreeOnly}
                value={stylePrompt}
                onChange={(e) => setStylePrompt(e.target.value)}
                placeholder="Editorial product photography, subtle rim light, ultra-clean"
                className="w-full rounded-xl bg-[#080D1B] border border-slate-800 focus:border-amber-500/60 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none disabled:opacity-50"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Image Model</label>
              <select
                disabled={isFreeOnly}
                value={selectedImageModel}
                onChange={(e) => setSelectedImageModel(e.target.value)}
                className="w-full rounded-xl bg-[#080D1B] border border-slate-800 px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-500/60 disabled:opacity-50"
              >
                {(imageModels.length > 0
                  ? imageModels
                  : [{ id: 'gemini-3.1-flash-lite-image', displayName: 'Gemini Flash Image (Paid Tier)' }]
                ).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.displayName} {isFreeOnly ? '(Paid - Blocked)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Aspect Ratio</label>
              <div className="grid grid-cols-3 gap-1.5">
                {ASPECT_RATIOS.map((ratio) => (
                  <button
                    key={ratio}
                    type="button"
                    disabled={isFreeOnly}
                    onClick={() => setAspectRatio(ratio)}
                    className={`min-h-[40px] py-2 rounded-lg text-xs font-mono transition-colors disabled:opacity-50 ${
                      aspectRatio === ratio
                        ? 'bg-amber-500 text-slate-950 font-semibold'
                        : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
                    }`}
                  >
                    {ratio}
                  </button>
                ))}
              </div>
            </div>

            {/* Optional Reference Image for Editing */}
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Reference Image (Optional Edit Mode)
              </label>
              <input
                ref={refInput}
                type="file"
                accept="image/*"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) readUploadedImage(file, setReferenceImage, setError);
                  e.target.value = '';
                }}
                className="hidden"
              />
              {referenceImage ? (
                <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-700 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <img
                      src={referenceImage.previewUrl}
                      alt="Reference upload"
                      className="w-10 h-10 rounded-lg object-cover shrink-0"
                    />
                    <span className="text-xs text-slate-200 truncate">{referenceImage.name}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setReferenceImage(null)}
                    className="p-1.5 text-slate-400 hover:text-white"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={isFreeOnly}
                  onClick={() => refInput.current?.click()}
                  className="w-full min-h-[44px] py-2.5 px-3 rounded-xl border border-dashed border-slate-700 hover:border-amber-500/50 text-xs text-slate-400 hover:text-slate-200 inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-45"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload source image to edit</span>
                </button>
              )}
            </div>

            {error && (
              <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs text-rose-200 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={isFreeOnly || loading || !prompt.trim()}
              className="w-full min-h-[44px] py-3 px-4 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 disabled:opacity-45 text-slate-950 text-sm font-bold inline-flex items-center justify-center gap-2 transition-all"
            >
              {isFreeOnly ? (
                <>
                  <Lock className="w-4 h-4" />
                  <span>Blocked in FREE_ONLY Mode</span>
                </>
              ) : loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Rendering Image…</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>{referenceImage ? 'Edit Image' : 'Generate Image'}</span>
                </>
              )}
            </button>
          </form>

          {/* Right Preview Canvas + Gallery (8 cols) */}
          <div className="xl:col-span-8 space-y-5">
            <section className="osbd-panel rounded-2xl p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-sm font-bold text-white">Preview Canvas</h3>
                {activeImage && (
                  <button
                    type="button"
                    onClick={() => handleDownload(activeImage)}
                    className="px-3 min-h-[36px] py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-white inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download PNG</span>
                  </button>
                )}
              </div>

              <div className="min-h-[240px] sm:min-h-[340px] rounded-xl bg-[#070B15] border border-slate-800/90 flex items-center justify-center overflow-hidden p-3 sm:p-4">
                {loading ? (
                  <div className="text-center space-y-2.5">
                    <Loader2 className="w-8 h-8 text-amber-400 animate-spin mx-auto" />
                    <div className="text-sm font-semibold text-white">Generating studio visual…</div>
                    <p className="text-xs text-slate-400">
                      Calling {selectedImageModel} via backend proxy
                    </p>
                  </div>
                ) : activeImage ? (
                  <img
                    src={activeImage.dataUrl}
                    alt={activeImage.prompt}
                    className="max-h-[460px] max-w-full w-auto rounded-lg object-contain shadow-2xl"
                  />
                ) : (
                  <div className="text-center space-y-2 py-12">
                    <ImageIcon className="w-10 h-10 text-slate-700 mx-auto" />
                    <div className="text-sm font-semibold text-slate-300">
                      {isFreeOnly
                        ? 'Free integration not configured'
                        : 'No images generated yet'}
                    </div>
                    <p className="text-xs text-slate-500 max-w-sm">
                      {isFreeOnly
                        ? 'Raster AI image generation is disabled under FREE_ONLY mode because Gemini image models require billing. Switch to Image Analysis & Prompt Studio above for free vision analysis.'
                        : 'Enter a prompt on the left to generate brand visuals, UI concepts, or campaign photography.'}
                    </p>
                  </div>
                )}
              </div>

              {activeImage && (
                <div className="text-xs text-slate-400 flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-slate-200 truncate max-w-full sm:max-w-xl">{activeImage.prompt}</span>
                  <span className="font-mono text-slate-500">
                    {activeImage.model} · {activeImage.aspectRatio} ·{' '}
                    {formatRelativeTime(activeImage.createdAt)}
                  </span>
                </div>
              )}
            </section>

            {/* Gallery */}
            <section className="osbd-panel rounded-2xl p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-white">
                Saved Asset Gallery ({gallery.length})
              </h3>
              {gallery.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No generated raster assets stored in this workspace.
                </p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                  {gallery.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveId(item.id)}
                      className={`group rounded-xl overflow-hidden border text-left transition-all ${
                        activeImage?.id === item.id
                          ? 'border-amber-400 ring-2 ring-amber-400/25'
                          : 'border-slate-800 hover:border-slate-600'
                      }`}
                    >
                      <div className="aspect-square bg-[#080D1B] overflow-hidden">
                        <img
                          src={item.dataUrl}
                          alt={item.prompt}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                        />
                      </div>
                      <div className="p-2 bg-[#0A1020]">
                        <div className="text-[11px] text-slate-200 truncate">{item.prompt}</div>
                        <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                          {item.aspectRatio}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
};
