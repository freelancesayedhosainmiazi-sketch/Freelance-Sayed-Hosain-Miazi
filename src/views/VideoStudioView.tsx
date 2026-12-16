import React, { useEffect, useState } from 'react';
import { AlertCircle, Download, Film, Loader2, Lock, Sparkles } from 'lucide-react';
import { apiRequest, formatRelativeTime } from '../lib/api';
import type {
  HistoryConversationDetailResponse,
  HistoryMessageRecord,
} from '../lib/historyTypes';
import type { AIUsageMode, GeneratedVideoItem } from '../lib/types';

interface VideoStudioViewProps {
  aiUsageMode: AIUsageMode;
  initialConversationId?: string;
  restoreNonce?: number;
  onDataMutated: () => void;
}

export const VideoStudioView: React.FC<VideoStudioViewProps> = ({
  aiUsageMode,
  initialConversationId,
  restoreNonce,
  onDataMutated,
}) => {
  const isFreeOnly = aiUsageMode === 'FREE_ONLY';
  const [conversationId, setConversationId] = useState<string | null>(
    initialConversationId || null
  );
  const [restoredMessages, setRestoredMessages] = useState<HistoryMessageRecord[]>([]);
  const [prompt, setPrompt] = useState('');
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '9:16'>('16:9');
  const [duration, setDuration] = useState('5s');
  const [resolution, setResolution] = useState('720p');
  const [videos, setVideos] = useState<GeneratedVideoItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<{ videos: GeneratedVideoItem[] }>('/api/videos')
      .then((res) => {
        setVideos(res.videos);
        if (res.videos.length > 0) setActiveId(res.videos[0].id);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!initialConversationId) return;
    let cancelled = false;
    apiRequest<HistoryConversationDetailResponse>(
      `/api/history/conversations/${initialConversationId}?msgLimit=40`
    )
      .then((res) => {
        if (cancelled) return;
        setConversationId(res.conversation.id);
        setRestoredMessages(res.messages);
        const lastUser = [...res.messages].reverse().find((m) => m.role === 'user');
        if (lastUser?.content) setPrompt(lastUser.content);
        const meta = res.conversation.metadata || {};
        if (meta.aspectRatio === '9:16' || meta.aspectRatio === '16:9') {
          setAspectRatio(meta.aspectRatio);
        }
        if (typeof meta.duration === 'string') setDuration(meta.duration);
        if (typeof meta.resolution === 'string') setResolution(meta.resolution);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to restore video session.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [initialConversationId, restoreNonce]);

  const activeVideo = videos.find((v) => v.id === activeId) || videos[0] || null;

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isFreeOnly) {
      setError(
        'Free integration not configured: AI video synthesis requires a paid API tier and is strictly blocked in FREE_ONLY mode.'
      );
      return;
    }
    if (!prompt.trim() || loading) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ video: GeneratedVideoItem; conversationId?: string }>(
        '/api/videos/generate',
        {
          method: 'POST',
          body: {
            prompt: prompt.trim(),
            aspectRatio,
            duration,
            resolution,
            conversationId: conversationId || undefined,
          },
        }
      );
      if (res.conversationId) setConversationId(res.conversationId);
      setVideos((prev) => [res.video, ...prev]);
      setActiveId(res.video.id);
      onDataMutated();
      window.dispatchEvent(new CustomEvent('osbd-history-updated'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Video generation failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
      <form onSubmit={handleGenerate} className="xl:col-span-4 osbd-panel rounded-2xl p-5 space-y-4 h-fit">
        <div>
          <h2 className="font-display text-base font-bold text-white">Video Studio</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Gemini Omni 1.2 Flash video synthesis workspace.
          </p>
        </div>

        {isFreeOnly && (
          <div className="p-3.5 rounded-xl bg-amber-500/12 border border-amber-500/35 space-y-1.5 text-xs">
            <div className="font-semibold text-amber-200 flex items-center gap-2">
              <Lock className="w-4 h-4 text-amber-400 shrink-0" />
              <span>Free integration not configured</span>
            </div>
            <p className="text-amber-100/80 leading-relaxed">
              <span className="font-mono">gemini-omni-1.2-flash</span> requires a paid billing plan and no free video generation API is connected. Calls are strictly blocked in{' '}
              <span className="font-mono">FREE_ONLY</span> mode.
            </p>
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1.5">Scene Prompt</label>
          <textarea
            rows={4}
            disabled={isFreeOnly}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Smooth cinematic tracking shot of a modern architectural studio at dusk…"
            className="w-full rounded-xl bg-[#080D1B] border border-slate-800 focus:border-cyan-500/60 p-3 text-sm text-white placeholder:text-slate-500 focus:outline-none resize-none disabled:opacity-50"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Aspect Ratio</label>
            <div className="grid grid-cols-2 gap-1.5">
              {(['16:9', '9:16'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  disabled={isFreeOnly}
                  onClick={() => setAspectRatio(r)}
                  className={`min-h-[40px] py-2 rounded-lg text-xs font-mono disabled:opacity-50 ${
                    aspectRatio === r
                      ? 'bg-cyan-500 text-slate-950 font-semibold'
                      : 'bg-slate-900 text-slate-400 border border-slate-800'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Duration</label>
            <select
              disabled={isFreeOnly}
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
              className="w-full min-h-[40px] rounded-lg bg-[#080D1B] border border-slate-800 px-3 py-2 text-xs text-white disabled:opacity-50"
            >
              <option value="5s">5 seconds</option>
              <option value="8s">8 seconds</option>
              <option value="10s">10 seconds</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1.5">Resolution</label>
          <div className="grid grid-cols-3 gap-1.5">
            {['360p', '720p', '1080p'].map((resOpt) => (
              <button
                key={resOpt}
                type="button"
                disabled={isFreeOnly}
                onClick={() => setResolution(resOpt)}
                className={`min-h-[40px] py-2 rounded-lg text-xs font-mono disabled:opacity-50 ${
                  resolution === resOpt
                    ? 'bg-cyan-500 text-slate-950 font-semibold'
                    : 'bg-slate-900 text-slate-400 border border-slate-800'
                }`}
              >
                {resOpt}
              </button>
            ))}
          </div>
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
          className="w-full min-h-[44px] py-3 px-4 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 disabled:opacity-45 text-white text-sm font-semibold inline-flex items-center justify-center gap-2"
        >
          {isFreeOnly ? (
            <>
              <Lock className="w-4 h-4" />
              <span>Blocked in FREE_ONLY Mode</span>
            </>
          ) : loading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Synthesizing Video…</span>
            </>
          ) : (
            <>
              <Sparkles className="w-4 h-4" />
              <span>Generate Video</span>
            </>
          )}
        </button>
      </form>

      <section className="xl:col-span-8 osbd-panel rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-sm font-bold text-white">Video Output Player</h3>
          {activeVideo && (
            <a
              href={activeVideo.dataUrl}
              download={`osbd-video-${activeVideo.id}.mp4`}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-white inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download MP4</span>
            </a>
          )}
        </div>

        <div className="min-h-[240px] sm:min-h-[360px] rounded-xl bg-[#070B15] border border-slate-800/90 flex items-center justify-center p-4">
          {loading ? (
            <div className="text-center space-y-2.5">
              <Loader2 className="w-9 h-9 text-cyan-400 animate-spin mx-auto" />
              <div className="text-sm font-semibold text-white">
                Rendering video clip with Gemini Omni 1.2 Flash…
              </div>
              <p className="text-xs text-slate-400">
                Video generation runs synchronously on the server.
              </p>
            </div>
          ) : activeVideo ? (
            <video src={activeVideo.dataUrl} controls className="max-h-[440px] rounded-lg w-full" />
          ) : (
            <div className="text-center space-y-2 py-12">
              <Film className="w-10 h-10 text-slate-700 mx-auto" />
              <div className="text-sm font-semibold text-slate-300">
                {isFreeOnly ? 'Free integration not configured' : 'No video clips rendered yet'}
              </div>
              <p className="text-xs text-slate-500 max-w-md">
                {isFreeOnly
                  ? 'AI video generation is disabled while AI_USAGE_MODE is locked to FREE_ONLY. Super Admin can review blocked paid services in Admin Panel > Free Services.'
                  : 'Configure a scene prompt, aspect ratio, and resolution on the left to generate agency motion clips.'}
              </p>
            </div>
          )}
        </div>

        {restoredMessages.length > 0 && (
          <div className="rounded-xl bg-[#091020] border border-slate-800 p-3 space-y-1.5 text-xs">
            <div className="text-[11px] font-semibold text-cyan-300">
              Restored Video Session ({restoredMessages.length} entries)
            </div>
            {restoredMessages.slice(-4).map((m) => (
              <div key={m.id} className="text-slate-300">
                <span className="font-mono text-[10px] uppercase text-slate-500 mr-1.5">
                  {m.role}:
                </span>
                <span>{m.content}</span>
              </div>
            ))}
          </div>
        )}

        {videos.length > 0 && (
          <div className="pt-2 border-t border-slate-800 space-y-2">
            <div className="text-xs font-semibold text-slate-300">
              Recent Renders ({videos.length})
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {videos.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setActiveId(v.id)}
                  className={`p-3 rounded-xl border text-left ${
                    activeVideo?.id === v.id
                      ? 'bg-cyan-500/15 border-cyan-500/40'
                      : 'bg-slate-900/60 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div className="text-xs text-white truncate">{v.prompt}</div>
                  <div className="text-[11px] font-mono text-slate-500 mt-1">
                    {v.aspectRatio} · {v.duration} · {v.resolution} ·{' '}
                    {formatRelativeTime(v.createdAt)}
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
