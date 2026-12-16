import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  History,
  Loader2,
  MessageSquare,
  Paperclip,
  Plus,
  RotateCcw,
  Send,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  apiRequest,
  downloadAuthorizedFile,
  fetchAuthorizedBlobUrl,
  formatRelativeTime,
  streamChatRequest,
} from '../lib/api';
import type {
  HistoryAttachmentRecord,
  HistoryConversationDetailResponse,
  HistoryConversationRecord,
  HistoryListResponse,
  HistoryMessageRecord,
} from '../lib/historyTypes';
import type { AIModelConfig, AIUsageMode, ChatAttachment, ProviderHealth } from '../lib/types';
import { AgentSparkEmblem } from '../components/BrandMark';
import { MarkdownRenderer } from '../components/MarkdownRenderer';
import { ModelPicker } from '../components/ModelPicker';

interface AiChatViewProps {
  models: AIModelConfig[];
  aiUsageMode: AIUsageMode;
  selectedModel: string;
  onSelectModel: (modelId: string) => void;
  providerHealth: ProviderHealth | null;
  initialConversationId?: string;
  restoreNonce?: number;
  onDataMutated: () => void;
}

interface FailedPromptState {
  prompt: string;
  userMessageId: string;
  attachments: ChatAttachment[];
  conversationId?: string;
}

export const AiChatView: React.FC<AiChatViewProps> = ({
  models,
  aiUsageMode,
  selectedModel,
  onSelectModel,
  providerHealth,
  initialConversationId,
  restoreNonce,
  onDataMutated,
}) => {
  const [conversations, setConversations] = useState<HistoryConversationRecord[]>([]);
  const [activeId, setActiveId] = useState<string | null>(initialConversationId || null);
  const [activeConversation, setActiveConversation] =
    useState<HistoryConversationRecord | null>(null);
  const [messages, setMessages] = useState<HistoryMessageRecord[]>([]);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [oldestLoadedSeq, setOldestLoadedSeq] = useState<number | null>(null);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false);

  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [failedRetry, setFailedRetry] = useState<FailedPromptState | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [imagePreviews, setImagePreviews] = useState<Record<string, string>>({});
  const imagePreviewsRef = useRef<Record<string, string>>({});

  const abortRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    imagePreviewsRef.current = imagePreviews;
  }, [imagePreviews]);

  useEffect(() => {
    return () => {
      Object.values(imagePreviewsRef.current).forEach((url) => URL.revokeObjectURL(url));
    };
  }, []);

  const fetchConversationList = useCallback(async () => {
    try {
      const res = await apiRequest<HistoryListResponse>(
        '/api/history/conversations?module=ai_chat&limit=40'
      );
      setConversations(res.conversations);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load chat history.');
    } finally {
      setLoadingList(false);
    }
  }, []);

  const loadConversationDetail = useCallback(async (id: string) => {
    setLoadingMessages(true);
    setError(null);
    setFailedRetry(null);
    try {
      const res = await apiRequest<HistoryConversationDetailResponse>(
        `/api/history/conversations/${id}?msgLimit=50`
      );
      setActiveId(res.conversation.id);
      setActiveConversation(res.conversation);
      setMessages(res.messages);
      setHasMoreMessages(res.hasMoreMessages);
      setOldestLoadedSeq(res.oldestLoadedSeq);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reopen conversation.');
    } finally {
      setLoadingMessages(false);
    }
  }, []);

  useEffect(() => {
    void fetchConversationList();
  }, [fetchConversationList]);

  useEffect(() => {
    if (initialConversationId) {
      void loadConversationDetail(initialConversationId);
    }
  }, [initialConversationId, restoreNonce, loadConversationDetail]);

  // Fetch authorized inline image previews for restored attachments
  useEffect(() => {
    let cancelled = false;
    const imageAtts: HistoryAttachmentRecord[] = [];
    for (const msg of messages) {
      for (const att of msg.attachments || []) {
        if (
          att.fileType.startsWith('image/') &&
          att.available !== false &&
          !att.storageReference.startsWith('kdoc:') &&
          !imagePreviewsRef.current[att.id]
        ) {
          imageAtts.push(att);
        }
      }
    }
    if (imageAtts.length === 0) return;

    Promise.all(
      imageAtts.map(async (att) => {
        try {
          const url = await fetchAuthorizedBlobUrl(
            `/api/history/attachments/${att.id}/download?inline=1`
          );
          if (!cancelled) {
            setImagePreviews((prev) => ({ ...prev, [att.id]: url }));
          } else {
            URL.revokeObjectURL(url);
          }
        } catch {
          // leave without inline preview; download button or missing notice remains
        }
      })
    ).catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [messages]);

  useEffect(() => {
    if (!loadingOlderMessages) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, streamingText, loadingOlderMessages]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [input]);

  const handleLoadOlderMessages = async () => {
    if (!activeId || oldestLoadedSeq === null || loadingOlderMessages) return;
    setLoadingOlderMessages(true);
    try {
      const res = await apiRequest<HistoryConversationDetailResponse>(
        `/api/history/conversations/${activeId}?msgLimit=50&beforeSeq=${oldestLoadedSeq}`
      );
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        const older = res.messages.filter((m) => !seen.has(m.id));
        return [...older, ...prev];
      });
      setHasMoreMessages(res.hasMoreMessages);
      setOldestLoadedSeq(res.oldestLoadedSeq);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load older messages.');
    } finally {
      setLoadingOlderMessages(false);
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      setError('Attachment exceeds 4 MB limit.');
      return;
    }
    const isText =
      file.type.startsWith('text/') ||
      /\.(ts|tsx|js|jsx|json|md|py|html|css|sql|csv|yml|yaml)$/i.test(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || '');
      const data = isText ? raw : raw.includes(',') ? raw.split(',')[1] : raw;
      setAttachments((prev) => [
        ...prev.slice(0, 2),
        {
          name: file.name,
          mimeType: file.type || (isText ? 'text/plain' : 'application/octet-stream'),
          data,
          isText,
          size: file.size,
        },
      ]);
    };
    if (isText) reader.readAsText(file);
    else reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSend = async (retryPayload?: FailedPromptState) => {
    const promptText = (retryPayload?.prompt ?? input).trim();
    if (!promptText || streaming) return;

    const currentAttachments = retryPayload ? retryPayload.attachments : [...attachments];
    const userMessageId =
      retryPayload?.userMessageId ||
      `msg-${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID().slice(0, 8) : Date.now()}`;
    const targetConvId = retryPayload?.conversationId ?? activeId ?? undefined;

    setError(null);
    setFailedRetry(null);
    if (!retryPayload) {
      setInput('');
      setAttachments([]);
    }
    setStreaming(true);
    setStreamingText('');

    const optimisticUserMsg: HistoryMessageRecord = {
      id: userMessageId,
      conversationId: targetConvId || 'pending',
      role: 'user',
      content: promptText,
      messageType: 'text',
      createdAt: new Date().toISOString(),
      model: selectedModel,
      metadata: {},
      status: 'completed',
      seq: (messages[messages.length - 1]?.seq || 0) + 1,
      attachments: currentAttachments.map((a, idx) => ({
        id: `temp-att-${idx}-${Date.now()}`,
        conversationId: targetConvId || 'pending',
        messageId: userMessageId,
        fileName: a.name,
        fileType: a.mimeType,
        storageReference: '',
        sizeBytes: a.size,
        createdAt: new Date().toISOString(),
        available: false,
      })),
    };

    setMessages((prev) => {
      if (prev.some((m) => m.id === userMessageId)) return prev;
      return [...prev, optimisticUserMsg];
    });

    const controller = new AbortController();
    abortRef.current = controller;

    let streamConvId = targetConvId;

    try {
      await streamChatRequest(
        {
          conversationId: targetConvId,
          prompt: promptText,
          model: selectedModel,
          userMessageId,
          attachments: currentAttachments,
        },
        {
          onMeta: (meta) => {
            streamConvId = meta.conversationId;
            setActiveId(meta.conversationId);
            setActiveConversation((prev) =>
              prev && prev.id === meta.conversationId
                ? prev
                : {
                    id: meta.conversationId,
                    userId: '',
                    title: meta.title || promptText.slice(0, 56),
                    module: 'ai_chat',
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString(),
                    lastMessageAt: new Date().toISOString(),
                    isPinned: false,
                    isArchived: false,
                    status: 'streaming',
                    projectId: null,
                    projectName: null,
                    model: meta.model,
                    titleEdited: false,
                    metadata: {},
                  }
            );
            window.dispatchEvent(new CustomEvent('osbd-history-updated'));
          },
          onDelta: (chunk) => {
            setStreamingText((prev) => prev + chunk);
          },
          onDone: (done) => {
            setStreamingText('');
            setStreaming(false);
            const assistantMsg: HistoryMessageRecord = {
              id: done.message.id,
              conversationId: done.conversationId,
              role: 'assistant',
              content: done.message.content,
              messageType: 'text',
              model: done.message.model || selectedModel,
              createdAt: done.message.createdAt,
              metadata: { tokensUsed: done.message.tokensUsed },
              status: 'completed',
              seq: (messages[messages.length - 1]?.seq || 0) + 2,
            };
            setMessages((prev) => {
              const filtered = prev.filter((m) => m.id !== assistantMsg.id);
              return [...filtered, assistantMsg];
            });
            void fetchConversationList();
            void loadConversationDetail(done.conversationId);
            window.dispatchEvent(new CustomEvent('osbd-history-updated'));
            onDataMutated();
          },
          onError: (msg) => {
            setError(`Save or response error: ${msg}`);
            setFailedRetry({
              prompt: promptText,
              userMessageId,
              attachments: currentAttachments,
              conversationId: streamConvId,
            });
            setStreaming(false);
            setStreamingText('');
            if (streamConvId) {
              void loadConversationDetail(streamConvId);
            }
          },
        },
        controller.signal
      );
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setError(err instanceof Error ? err.message : 'Chat stream failed.');
        setFailedRetry({
          prompt: promptText,
          userMessageId,
          attachments: currentAttachments,
          conversationId: streamConvId,
        });
      }
    } finally {
      setStreaming(false);
      abortRef.current = null;
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
    setStreaming(false);
    const partial = streamingText;
    if (partial.trim() && activeId) {
      window.setTimeout(() => {
        void loadConversationDetail(activeId);
        void fetchConversationList();
      }, 300);
    }
  };

  const handleDeleteConversation = async (id: string) => {
    try {
      await apiRequest(`/api/history/conversations/${id}`, { method: 'DELETE' });
      setConversations((prev) => prev.filter((c) => c.id !== id));
      setConfirmDeleteId(null);
      if (activeId === id) {
        setActiveId(null);
        setActiveConversation(null);
        setMessages([]);
      }
      window.dispatchEvent(new CustomEvent('osbd-history-updated'));
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete conversation.');
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // ignore
    }
  };

  const renderHistoryList = () => (
    <div className="flex-1 overflow-y-auto p-2 space-y-1">
      {loadingList ? (
        <div className="p-3 space-y-2">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-10 rounded-xl bg-slate-800/40 animate-pulse" />
          ))}
        </div>
      ) : conversations.length === 0 ? (
        <div className="p-6 text-center text-xs text-slate-500">No chats yet.</div>
      ) : (
        conversations.map((conv) => (
          <div
            key={conv.id}
            className={`group flex items-center justify-between gap-2 px-3 py-2 rounded-xl transition-colors ${
              activeId === conv.id
                ? 'bg-blue-600/20 border border-blue-500/35 text-white'
                : 'hover:bg-slate-800/60 border border-transparent text-slate-300'
            }`}
          >
            <button
              type="button"
              onClick={() => {
                void loadConversationDetail(conv.id);
                setHistoryDrawerOpen(false);
                setConfirmDeleteId(null);
              }}
              className="flex-1 min-w-0 text-left"
            >
              <div className="text-[13px] font-medium truncate">{conv.title}</div>
              <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums flex items-center gap-1.5">
                <span>{formatRelativeTime(conv.lastMessageAt || conv.updatedAt)}</span>
                {conv.status === 'interrupted' && (
                  <span className="text-amber-400">· Interrupted</span>
                )}
              </div>
            </button>
            {confirmDeleteId === conv.id ? (
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleDeleteConversation(conv.id)}
                  className="px-2 py-1 rounded bg-rose-600 text-[10px] font-semibold text-white"
                >
                  Delete
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteId(null)}
                  className="p-1 text-slate-400 hover:text-white"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDeleteId(conv.id)}
                aria-label="Delete conversation"
                className="opacity-100 lg:opacity-0 lg:group-hover:opacity-100 p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-all shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        ))
      )}
    </div>
  );

  return (
    <div className="relative h-full flex rounded-2xl osbd-panel overflow-hidden">
      {/* Slide-Over Chat History Drawer (available on all viewports via composer icon) */}
      {historyDrawerOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex"
          onClick={() => setHistoryDrawerOpen(false)}
        >
          <aside
            className="w-80 max-w-[85vw] h-full bg-[#0A1020] border-r border-slate-800 flex flex-col shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-3.5 border-b border-slate-800 flex items-center justify-between">
              <span className="font-display text-sm font-semibold text-white">Recent AI Chats</span>
              <button
                type="button"
                onClick={() => setHistoryDrawerOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {renderHistoryList()}
          </aside>
        </div>
      )}

      {/* Clean Distraction-Free Chat Column */}
      <section className="flex-1 flex flex-col min-w-0 min-h-0 h-full bg-[#090E1C]/60">
        {!providerHealth?.configured && (
          <div className="px-3.5 py-2 bg-amber-500/10 border-b border-amber-500/25 text-xs text-amber-200 flex items-center gap-2 shrink-0">
            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              Add GEMINI_API_KEY in Settings &gt; Secrets to enable live Gemini responses.
            </span>
          </div>
        )}

        {/* Messages Viewport */}
        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-3 sm:px-6 py-4 sm:py-6">
          <div className="max-w-3xl mx-auto min-h-full flex flex-col">
            {loadingMessages && messages.length === 0 ? (
              <div className="my-auto flex items-center justify-center gap-2 text-xs text-slate-400 py-8">
                <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
                <span>Restoring conversation…</span>
              </div>
            ) : messages.length === 0 && !streaming ? (
              <div className="my-auto flex flex-col items-center text-center py-6">
                <AgentSparkEmblem className="w-11 h-11 sm:w-12 sm:h-12 mb-3" />
                <h2 className="font-display text-lg sm:text-xl font-bold text-white">
                  What can I help with?
                </h2>
                <p className="text-xs text-slate-500 mt-1 font-mono">{selectedModel}</p>
              </div>
            ) : (
              <div className="space-y-4 pb-2">
                {activeConversation && (
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800/60 text-xs text-slate-400">
                    <span className="truncate font-medium text-slate-200">
                      {activeConversation.title}
                    </span>
                    {hasMoreMessages && (
                      <button
                        type="button"
                        disabled={loadingOlderMessages}
                        onClick={() => void handleLoadOlderMessages()}
                        className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 hover:border-blue-500/40 text-[11px] text-slate-300 hover:text-white shrink-0"
                      >
                        {loadingOlderMessages ? 'Loading…' : 'Load older messages'}
                      </button>
                    )}
                  </div>
                )}

                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex gap-3 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    {msg.role === 'assistant' && (
                      <div className="hidden sm:flex w-7 h-7 rounded-lg bg-blue-500/15 border border-blue-500/30 items-center justify-center shrink-0 mt-1">
                        <MessageSquare className="w-3.5 h-3.5 text-blue-400" />
                      </div>
                    )}
                    <div
                      className={
                        msg.role === 'user'
                          ? 'max-w-[88%] sm:max-w-[75%] min-w-0 rounded-2xl rounded-tr-sm px-3.5 sm:px-4 py-2.5 bg-blue-600 text-white break-words'
                          : 'w-full min-w-0 text-slate-100'
                      }
                    >
                      {msg.attachments && msg.attachments.length > 0 && (
                        <div className="mb-2 flex flex-wrap gap-2">
                          {msg.attachments.map((att) => (
                            <div key={att.id} className="space-y-1 max-w-full">
                              {imagePreviews[att.id] && (
                                <img
                                  src={imagePreviews[att.id]}
                                  alt={att.fileName}
                                  className="max-h-40 rounded-lg border border-black/30 object-contain"
                                />
                              )}
                              {att.available !== false && !att.storageReference.startsWith('kdoc:') ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void downloadAuthorizedFile(
                                      `/api/history/attachments/${att.id}/download`,
                                      att.fileName
                                    )
                                  }
                                  className="inline-flex items-center gap-1.5 text-[11px] px-2 py-0.5 rounded bg-black/25 hover:bg-black/40 text-blue-100 max-w-full truncate"
                                >
                                  <Download className="w-3 h-3 shrink-0" />
                                  <span className="truncate">{att.fileName}</span>
                                </button>
                              ) : (
                                <span className="inline-flex items-center gap-1.5 text-[11px] px-2 py-0.5 rounded bg-black/25 text-blue-100 max-w-full truncate">
                                  <Paperclip className="w-3 h-3 shrink-0" />
                                  <span className="truncate">{att.fileName}</span>
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      {msg.role === 'user' ? (
                        <p className="text-sm whitespace-pre-wrap break-words leading-relaxed">
                          {msg.content}
                        </p>
                      ) : (
                        <div
                          className={`rounded-2xl border px-3.5 sm:px-4 py-3 overflow-hidden ${
                            msg.status === 'failed'
                              ? 'bg-rose-500/10 border-rose-500/30'
                              : msg.status === 'interrupted'
                                ? 'bg-[#0D1528] border-amber-500/35'
                                : 'bg-[#0D1528] border-slate-800/80'
                          }`}
                        >
                          {msg.status === 'interrupted' && (
                            <div className="mb-2 inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[11px] font-medium">
                              <AlertCircle className="w-3 h-3" />
                              <span>Partial response (interrupted)</span>
                            </div>
                          )}
                          <MarkdownRenderer content={msg.content} />
                          <div className="mt-2.5 pt-2 border-t border-slate-800/70 flex items-center justify-between gap-4 text-[11px] text-slate-500">
                            <span className="font-mono truncate">{msg.model || selectedModel}</span>
                            <button
                              type="button"
                              onClick={() => void handleCopy(msg.id, msg.content)}
                              className="inline-flex items-center gap-1 text-slate-400 hover:text-white transition-colors shrink-0"
                            >
                              {copiedId === msg.id ? (
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                              <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                ))}

                {streaming && (
                  <div className="flex gap-3 justify-start">
                    <div className="hidden sm:flex w-7 h-7 rounded-lg bg-blue-500/15 border border-blue-500/30 items-center justify-center shrink-0 mt-1">
                      <MessageSquare className="w-3.5 h-3.5 text-blue-400" />
                    </div>
                    <div className="w-full min-w-0 rounded-2xl px-4 py-3 bg-[#0D1528] border border-blue-500/30 text-slate-100">
                      {streamingText ? (
                        <MarkdownRenderer content={streamingText} />
                      ) : (
                        <span className="text-xs text-slate-400">Thinking…</span>
                      )}
                    </div>
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>
            )}
          </div>
        </div>

        {/* Error Banner with Explicit Retry Option */}
        {error && (
          <div className="px-3.5 sm:px-6 pb-2 shrink-0">
            <div className="max-w-3xl mx-auto p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs text-rose-200 flex flex-wrap items-center justify-between gap-2">
              <span>{error}</span>
              <div className="flex items-center gap-2 shrink-0">
                {failedRetry && (
                  <button
                    type="button"
                    onClick={() => void handleSend(failedRetry)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-semibold"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Retry</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setFailedRetry(null);
                  }}
                  className="text-rose-300 hover:text-white shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Minimal Composer */}
        <div className="px-3 sm:px-6 pb-3 pt-1 shrink-0">
          <div className="max-w-3xl mx-auto rounded-2xl bg-[#0F172A] border border-slate-700/80 focus-within:border-blue-500/60 transition-colors p-2 sm:p-2.5">
            {attachments.length > 0 && (
              <div className="mb-2 px-1 flex flex-wrap gap-1.5">
                {attachments.map((att, idx) => (
                  <span
                    key={idx}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800 text-xs text-slate-200"
                  >
                    <Paperclip className="w-3 h-3 text-blue-400" />
                    <span className="max-w-[160px] truncate">{att.name}</span>
                    <button
                      type="button"
                      onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-slate-400 hover:text-white"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSend();
              }}
              className="space-y-1.5"
            >
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                onChange={handleFileSelect}
                accept=".txt,.md,.json,.ts,.tsx,.js,.jsx,.py,.html,.css,.sql,.csv,image/*"
              />

              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSend();
                  }
                }}
                placeholder="Message…"
                className="w-full resize-none bg-transparent px-2 py-1.5 text-sm text-white placeholder:text-slate-500 focus:outline-none min-h-[38px] max-h-[140px]"
              />

              <div className="flex items-center justify-between gap-1.5 sm:gap-2 pt-1 border-t border-slate-800/70">
                <div className="flex items-center gap-0.5 sm:gap-1 min-w-0">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    title="Attach file or image"
                    className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/70 transition-colors"
                  >
                    <Paperclip className="w-4 h-4" />
                  </button>
                  {conversations.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setHistoryDrawerOpen(true)}
                      title="Previous AI chats"
                      className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/70 transition-colors"
                    >
                      <History className="w-4 h-4" />
                    </button>
                  )}
                  {activeConversation && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveId(null);
                        setActiveConversation(null);
                        setMessages([]);
                        setHasMoreMessages(false);
                        setOldestLoadedSeq(null);
                        setError(null);
                        setFailedRetry(null);
                      }}
                      title="New chat"
                      className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/70 transition-colors"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                  <ModelPicker
                    models={models}
                    aiUsageMode={aiUsageMode}
                    selectedModel={selectedModel}
                    onSelectModel={onSelectModel}
                    compact
                  />

                  {streaming ? (
                    <button
                      type="button"
                      onClick={handleStop}
                      className="px-3 sm:px-4 min-h-[36px] py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Square className="w-3.5 h-3.5" />
                      <span>Stop</span>
                    </button>
                  ) : (
                    <button
                      type="submit"
                      disabled={!input.trim()}
                      className="px-3 sm:px-4 min-h-[36px] py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Send</span>
                    </button>
                  )}
                </div>
              </div>
            </form>
          </div>
        </div>
      </section>
    </div>
  );
};
