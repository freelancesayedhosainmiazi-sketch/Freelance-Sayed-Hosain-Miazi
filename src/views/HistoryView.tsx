import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  ArrowRight,
  Bot,
  CandlestickChart,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Code2,
  Download,
  Edit3,
  Film,
  Image as ImageIcon,
  Loader2,
  MessageSquare,
  Paperclip,
  Pin,
  PinOff,
  RefreshCw,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  apiRequest,
  downloadAuthorizedFile,
  fetchAuthorizedBlobUrl,
  formatRelativeTime,
} from '../lib/api';
import type {
  HistoryAttachmentRecord,
  HistoryConversationDetailResponse,
  HistoryConversationRecord,
  HistoryConversationStatus,
  HistoryListResponse,
  HistoryModule,
} from '../lib/historyTypes';
import type { NavSection, SafeUser } from '../lib/types';
import { MarkdownRenderer } from '../components/MarkdownRenderer';

interface HistoryViewProps {
  user?: SafeUser | null;
  onNavigate: (section: NavSection, targetId?: string) => void;
}

type DateGroupKey =
  | 'Pinned'
  | 'Today'
  | 'Yesterday'
  | 'Previous 7 Days'
  | 'Previous 30 Days'
  | 'Older';

const MODULE_META: Record<
  HistoryModule,
  {
    label: string;
    shortLabel: string;
    navSection: NavSection;
    icon: React.ComponentType<{ className?: string }>;
    accentClass: string;
  }
> = {
  ai_chat: {
    label: 'AI Chat',
    shortLabel: 'Chat',
    navSection: 'chat',
    icon: MessageSquare,
    accentClass: 'text-blue-400 bg-blue-500/10 border-blue-500/25',
  },
  agent_mode: {
    label: 'Agent Mode',
    shortLabel: 'Agents',
    navSection: 'agent-mode',
    icon: Bot,
    accentClass: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/25',
  },
  coding_studio: {
    label: 'Coding Studio',
    shortLabel: 'Coding',
    navSection: 'coding',
    icon: Code2,
    accentClass: 'text-indigo-400 bg-indigo-500/10 border-indigo-500/25',
  },
  image_studio: {
    label: 'Image Studio',
    shortLabel: 'Image',
    navSection: 'image',
    icon: ImageIcon,
    accentClass: 'text-amber-400 bg-amber-500/10 border-amber-500/25',
  },
  video_studio: {
    label: 'Video Studio',
    shortLabel: 'Video',
    navSection: 'video',
    icon: Film,
    accentClass: 'text-cyan-400 bg-cyan-500/10 border-cyan-500/25',
  },
  quotex_lab: {
    label: 'Quotex Research Lab',
    shortLabel: 'Quotex',
    navSection: 'quotex-lab',
    icon: CandlestickChart,
    accentClass: 'text-purple-400 bg-purple-500/10 border-purple-500/25',
  },
};

function getDateGroup(conv: HistoryConversationRecord): DateGroupKey {
  if (conv.isPinned) return 'Pinned';
  const ts = new Date(conv.lastMessageAt || conv.updatedAt || conv.createdAt).getTime();
  if (!Number.isFinite(ts)) return 'Older';
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startYesterday = startToday - 24 * 60 * 60 * 1000;
  const start7Days = startToday - 7 * 24 * 60 * 60 * 1000;
  const start30Days = startToday - 30 * 24 * 60 * 60 * 1000;
  if (ts >= startToday) return 'Today';
  if (ts >= startYesterday) return 'Yesterday';
  if (ts >= start7Days) return 'Previous 7 Days';
  if (ts >= start30Days) return 'Previous 30 Days';
  return 'Older';
}

function formatStatusBadge(status: HistoryConversationStatus): {
  label: string;
  classes: string;
} {
  switch (status) {
    case 'completed':
      return {
        label: 'Completed',
        classes: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25',
      };
    case 'interrupted':
      return {
        label: 'Interrupted',
        classes: 'bg-amber-500/10 text-amber-300 border-amber-500/30',
      };
    case 'pending_approval':
      return {
        label: 'Pending Approval',
        classes: 'bg-amber-500/15 text-amber-200 border-amber-500/35',
      };
    case 'paused':
      return {
        label: 'Paused',
        classes: 'bg-slate-700/40 text-amber-200 border-slate-600',
      };
    case 'failed':
      return {
        label: 'Failed',
        classes: 'bg-rose-500/10 text-rose-300 border-rose-500/30',
      };
    case 'cancelled':
      return {
        label: 'Cancelled',
        classes: 'bg-slate-800 text-slate-400 border-slate-700',
      };
    case 'streaming':
      return {
        label: 'In Progress',
        classes: 'bg-blue-500/15 text-blue-300 border-blue-500/30',
      };
    default:
      return {
        label: 'Active',
        classes: 'bg-slate-800/80 text-slate-300 border-slate-700',
      };
  }
}

const AuthorizedAttachmentChip: React.FC<{ attachment: HistoryAttachmentRecord }> = ({
  attachment,
}) => {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const isImage = attachment.fileType.startsWith('image/');

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    if (isImage && attachment.available !== false) {
      fetchAuthorizedBlobUrl(`/api/history/attachments/${attachment.id}/download?inline=1`)
        .then((url) => {
          if (active) {
            createdUrl = url;
            setPreviewUrl(url);
          } else {
            URL.revokeObjectURL(url);
          }
        })
        .catch(() => {
          // preview optional; download button still shows status
        });
    }
    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [attachment.id, attachment.available, isImage]);

  const handleDownload = async () => {
    if (attachment.available === false || downloading) return;
    setDownloading(true);
    setErrMsg(null);
    try {
      await downloadAuthorizedFile(
        `/api/history/attachments/${attachment.id}/download`,
        attachment.fileName
      );
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Download failed.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-2 space-y-2 max-w-xs">
      {previewUrl && (
        <img
          src={previewUrl}
          alt={attachment.fileName}
          className="max-h-40 w-auto rounded-lg object-contain border border-slate-800 bg-[#070B15]"
        />
      )}
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-1.5 min-w-0 text-slate-200">
          <Paperclip className="w-3 h-3 text-blue-400 shrink-0" />
          <span className="truncate">{attachment.fileName}</span>
        </div>
        {attachment.available === false ? (
          <span className="text-[10px] text-amber-300 shrink-0">File unavailable</span>
        ) : (
          <button
            type="button"
            onClick={() => void handleDownload()}
            disabled={downloading}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 hover:bg-blue-600 text-slate-200 hover:text-white transition-colors shrink-0"
          >
            {downloading ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Download className="w-3 h-3" />
            )}
            <span>Save</span>
          </button>
        )}
      </div>
      {errMsg && <div className="text-[10px] text-rose-300">{errMsg}</div>}
    </div>
  );
};

export const HistoryView: React.FC<HistoryViewProps> = ({ user, onNavigate }) => {
  const isAdmin = user?.role === 'Super Admin' || user?.role === 'Admin';

  const [moduleFilter, setModuleFilter] = useState<'all' | HistoryModule>('all');
  const [archivedView, setArchivedView] = useState(false);
  const [scope, setScope] = useState<'mine' | 'team'>('mine');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');

  const [conversations, setConversations] = useState<HistoryConversationRecord[]>([]);
  const [countsByModule, setCountsByModule] = useState<Record<string, number>>({ all: 0 });
  const [totalCount, setTotalCount] = useState(0);
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<HistoryConversationDetailResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [loadingOlderMsgs, setLoadingOlderMsgs] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [showTaskTrace, setShowTaskTrace] = useState(false);

  // Rename state
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  // Permanent delete confirmation modal state
  const [deleteTarget, setDeleteTarget] = useState<HistoryConversationRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const selectedIdRef = useRef<string | null>(null);
  selectedIdRef.current = selectedId;

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const fetchList = useCallback(
    async (cursorOffset = 0, append = false) => {
      if (append) setLoadingMore(true);
      else setLoadingList(true);
      setListError(null);

      try {
        const params = new URLSearchParams({
          module: moduleFilter,
          archived: archivedView ? 'true' : 'false',
          scope: isAdmin ? scope : 'mine',
          limit: '30',
          cursor: String(cursorOffset),
        });
        if (debouncedQuery) params.set('q', debouncedQuery);

        const res = await apiRequest<HistoryListResponse>(
          `/api/history/conversations?${params.toString()}`
        );

        setConversations((prev) => {
          if (!append) return res.conversations;
          const existing = new Set(prev.map((c) => c.id));
          return [...prev, ...res.conversations.filter((c) => !existing.has(c.id))];
        });
        setCountsByModule(res.countsByModule || { all: res.total });
        setTotalCount(res.total);
        setNextCursor(res.nextCursor);
        setHasMore(res.hasMore);

        // Auto-select first conversation on desktop if nothing selected or current disappeared
        if (!append) {
          const cur = selectedIdRef.current;
          if (!cur && res.conversations.length > 0 && window.innerWidth >= 1024) {
            setSelectedId(res.conversations[0].id);
          } else if (cur && !res.conversations.some((c) => c.id === cur)) {
            setSelectedId(
              res.conversations.length > 0 && window.innerWidth >= 1024
                ? res.conversations[0].id
                : null
            );
          }
        }
      } catch (err) {
        setListError(err instanceof Error ? err.message : 'Failed to load conversation history.');
      } finally {
        setLoadingList(false);
        setLoadingMore(false);
      }
    },
    [moduleFilter, archivedView, scope, isAdmin, debouncedQuery]
  );

  useEffect(() => {
    void fetchList(0, false);
  }, [fetchList]);

  const loadDetail = useCallback(async (convId: string) => {
    setLoadingDetail(true);
    setDetailError(null);
    setShowTaskTrace(false);
    try {
      const res = await apiRequest<HistoryConversationDetailResponse>(
        `/api/history/conversations/${convId}?msgLimit=50`
      );
      setDetail(res);
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'Failed to load conversation.');
      setDetail(null);
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    if (selectedId) {
      void loadDetail(selectedId);
    } else {
      setDetail(null);
    }
  }, [selectedId, loadDetail]);

  const handleLoadOlderMessages = async () => {
    if (!detail || !detail.hasMoreMessages || !detail.oldestLoadedSeq || loadingOlderMsgs) return;
    setLoadingOlderMsgs(true);
    try {
      const older = await apiRequest<HistoryConversationDetailResponse>(
        `/api/history/conversations/${detail.conversation.id}?msgLimit=50&beforeSeq=${detail.oldestLoadedSeq}`
      );
      setDetail((prev) => {
        if (!prev) return older;
        const existingIds = new Set(prev.messages.map((m) => m.id));
        const prepended = older.messages.filter((m) => !existingIds.has(m.id));
        return {
          ...prev,
          messages: [...prepended, ...prev.messages],
          hasMoreMessages: older.hasMoreMessages,
          oldestLoadedSeq: older.oldestLoadedSeq,
        };
      });
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'Failed to load older messages.');
    } finally {
      setLoadingOlderMsgs(false);
    }
  };

  const handlePatchConversation = async (
    convId: string,
    patch: { title?: string; isPinned?: boolean; isArchived?: boolean }
  ) => {
    setActionBusyId(convId);
    try {
      const res = await apiRequest<{ conversation: HistoryConversationRecord }>(
        `/api/history/conversations/${convId}`,
        { method: 'PATCH', body: patch }
      );
      if (detail?.conversation.id === convId) {
        setDetail((prev) => (prev ? { ...prev, conversation: res.conversation } : prev));
      }
      await fetchList(0, false);
      window.dispatchEvent(new CustomEvent('osbd-history-updated'));
    } catch (err) {
      setListError(err instanceof Error ? err.message : 'Failed to update conversation.');
    } finally {
      setActionBusyId(null);
    }
  };

  const handleCommitRename = async (convId: string) => {
    const trimmed = renameValue.trim();
    setRenamingId(null);
    if (!trimmed) return;
    await handlePatchConversation(convId, { title: trimmed });
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/history/conversations/${deleteTarget.id}`, { method: 'DELETE' });
      if (selectedId === deleteTarget.id) {
        setSelectedId(null);
        setDetail(null);
      }
      setDeleteTarget(null);
      await fetchList(0, false);
      window.dispatchEvent(new CustomEvent('osbd-history-updated'));
    } catch (err) {
      setListError(err instanceof Error ? err.message : 'Failed to delete conversation.');
    } finally {
      setDeleting(false);
    }
  };

  const groupedConversations = useMemo(() => {
    const order: DateGroupKey[] = [
      'Pinned',
      'Today',
      'Yesterday',
      'Previous 7 Days',
      'Previous 30 Days',
      'Older',
    ];
    const map = new Map<DateGroupKey, HistoryConversationRecord[]>();
    for (const k of order) map.set(k, []);
    for (const conv of conversations) {
      const g = getDateGroup(conv);
      map.get(g)!.push(conv);
    }
    return order
      .map((label) => ({ label, items: map.get(label)! }))
      .filter((g) => g.items.length > 0);
  }, [conversations]);

  const moduleTabs: Array<{ id: 'all' | HistoryModule; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'ai_chat', label: 'AI Chat' },
    { id: 'agent_mode', label: 'Agent Mode' },
    { id: 'coding_studio', label: 'Coding' },
    { id: 'image_studio', label: 'Image' },
    { id: 'video_studio', label: 'Video' },
    { id: 'quotex_lab', label: 'Quotex Lab' },
  ];

  const activeConv = detail?.conversation || conversations.find((c) => c.id === selectedId) || null;
  const activeMeta = activeConv ? MODULE_META[activeConv.module] : null;

  return (
    <div className="space-y-4">
      {/* Top Search & Filters Bar */}
      <div className="osbd-panel rounded-2xl p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-xl">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search conversations by title, message content, project, or studio…"
              className="w-full pl-9 pr-8 py-2 rounded-xl bg-[#080D1B] border border-slate-800 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isAdmin && (
              <div className="inline-flex p-0.5 rounded-xl bg-slate-900 border border-slate-800 text-xs">
                <button
                  type="button"
                  onClick={() => setScope('mine')}
                  className={`px-2.5 py-1.5 rounded-lg transition-colors ${
                    scope === 'mine' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  My History
                </button>
                <button
                  type="button"
                  onClick={() => setScope('team')}
                  className={`px-2.5 py-1.5 rounded-lg inline-flex items-center gap-1 transition-colors ${
                    scope === 'team' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Users className="w-3 h-3" />
                  <span>Team</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setArchivedView((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 min-h-[34px] rounded-xl border text-xs font-medium transition-colors ${
                archivedView
                  ? 'bg-amber-500/15 border-amber-500/35 text-amber-200'
                  : 'bg-slate-900/90 border-slate-800 text-slate-300 hover:text-white'
              }`}
            >
              <Archive className="w-3.5 h-3.5" />
              <span>{archivedView ? 'Viewing Archived' : 'Archived'}</span>
            </button>

            <button
              type="button"
              onClick={() => void fetchList(0, false)}
              title="Refresh history"
              className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:text-white"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Module Filter Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
          {moduleTabs.map((tab) => {
            const count = countsByModule[tab.id] ?? 0;
            const active = moduleFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setModuleFilter(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-900/80 border border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`font-mono text-[10px] px-1.5 py-0.2 rounded-full ${
                    active ? 'bg-black/25 text-white' : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {listError && (
        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 flex items-center justify-between gap-2">
          <span>{listError}</span>
          <button
            type="button"
            onClick={() => void fetchList(0, false)}
            className="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-white"
          >
            Retry
          </button>
        </div>
      )}

      {/* Main Split View: ChatGPT-Style Date-Grouped List (Left) + Conversation Reader (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:h-[calc(100dvh-280px)] lg:min-h-[500px]">
        {/* Left Sidebar List (Hidden on mobile when a conversation detail is open) */}
        <aside
          className={`lg:col-span-5 xl:col-span-4 osbd-panel rounded-2xl flex flex-col overflow-hidden ${
            selectedId ? 'hidden lg:flex' : 'flex'
          } max-h-[70dvh] lg:max-h-none`}
        >
          <div className="px-4 py-3 border-b border-slate-800/80 flex items-center justify-between text-xs">
            <span className="font-display font-semibold text-white">
              {archivedView ? 'Archived Sessions' : 'Saved Conversations'}
            </span>
            <span className="font-mono text-slate-400 tabular-nums">{totalCount} total</span>
          </div>

          <div className="flex-1 overflow-y-auto p-2.5 space-y-4">
            {loadingList ? (
              <div className="space-y-2 p-2">
                {[1, 2, 3, 4, 5].map((i) => (
                  <div key={i} className="h-14 rounded-xl bg-slate-800/40 animate-pulse" />
                ))}
              </div>
            ) : conversations.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <Clock className="w-8 h-8 text-slate-600 mx-auto" />
                <div className="text-sm font-semibold text-slate-300">
                  {debouncedQuery
                    ? 'No matching conversations'
                    : archivedView
                    ? 'No archived conversations'
                    : 'No saved conversations yet'}
                </div>
                <p className="text-xs text-slate-500">
                  {debouncedQuery
                    ? 'Try a different keyword or clear the module filter.'
                    : 'Messages and sessions across Chat, Agent Mode, Coding, Image, Video, and Quotex Lab save here automatically.'}
                </p>
              </div>
            ) : (
              groupedConversations.map((group) => (
                <div key={group.label} className="space-y-1">
                  <div className="px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                    {group.label === 'Pinned' && <Pin className="w-3 h-3 text-amber-400" />}
                    <span>{group.label}</span>
                  </div>

                  {group.items.map((conv) => {
                    const meta = MODULE_META[conv.module];
                    const Icon = meta.icon;
                    const active = selectedId === conv.id;
                    const statusBadge = formatStatusBadge(conv.status);
                    const isRenaming = renamingId === conv.id;

                    return (
                      <div
                        key={conv.id}
                        className={`group rounded-xl border p-2.5 transition-colors ${
                          active
                            ? 'bg-blue-600/15 border-blue-500/45'
                            : 'bg-[#090F1E]/70 border-slate-800/70 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          {isRenaming ? (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                void handleCommitRename(conv.id);
                              }}
                              className="flex-1 flex items-center gap-1"
                            >
                              <input
                                type="text"
                                autoFocus
                                value={renameValue}
                                onChange={(e) => setRenameValue(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Escape') setRenamingId(null);
                                }}
                                className="flex-1 min-w-0 px-2 py-1 rounded-lg bg-slate-950 border border-blue-500 text-xs text-white focus:outline-none"
                              />
                              <button
                                type="submit"
                                className="p-1 rounded-lg bg-blue-600 text-white"
                                aria-label="Save title"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                            </form>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setSelectedId(conv.id)}
                              className="flex-1 min-w-0 text-left space-y-1"
                            >
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${meta.accentClass}`}
                                >
                                  <Icon className="w-3 h-3" />
                                </span>
                                <span className="text-[13px] font-medium text-white truncate">
                                  {conv.title}
                                </span>
                              </div>

                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-slate-400">
                                <span>{meta.shortLabel}</span>
                                {conv.projectName && (
                                  <>
                                    <span>·</span>
                                    <span className="truncate max-w-[130px] text-slate-300">
                                      {conv.projectName}
                                    </span>
                                  </>
                                )}
                                <span>·</span>
                                <span className="tabular-nums">
                                  {formatRelativeTime(conv.lastMessageAt || conv.updatedAt)}
                                </span>
                                {conv.status !== 'completed' && conv.status !== 'active' && (
                                  <span
                                    className={`px-1.5 py-0.2 rounded border text-[9.5px] ${statusBadge.classes}`}
                                  >
                                    {statusBadge.label}
                                  </span>
                                )}
                              </div>
                            </button>
                          )}

                          {/* Quick Row Actions */}
                          {!isRenaming && (
                            <div className="flex items-center gap-0.5 shrink-0 opacity-100 lg:opacity-0 lg:group-hover:opacity-100 transition-opacity">
                              <button
                                type="button"
                                disabled={actionBusyId === conv.id}
                                onClick={() => {
                                  setRenamingId(conv.id);
                                  setRenameValue(conv.title);
                                }}
                                title="Rename"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={actionBusyId === conv.id}
                                onClick={() =>
                                  void handlePatchConversation(conv.id, {
                                    isPinned: !conv.isPinned,
                                  })
                                }
                                title={conv.isPinned ? 'Unpin' : 'Pin'}
                                className={`p-1.5 rounded-lg hover:bg-slate-800 ${
                                  conv.isPinned
                                    ? 'text-amber-400'
                                    : 'text-slate-400 hover:text-white'
                                }`}
                              >
                                {conv.isPinned ? (
                                  <PinOff className="w-3.5 h-3.5" />
                                ) : (
                                  <Pin className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                disabled={actionBusyId === conv.id}
                                onClick={() =>
                                  void handlePatchConversation(conv.id, {
                                    isArchived: !conv.isArchived,
                                  })
                                }
                                title={conv.isArchived ? 'Restore' : 'Archive'}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-amber-300 hover:bg-slate-800"
                              >
                                {conv.isArchived ? (
                                  <ArchiveRestore className="w-3.5 h-3.5" />
                                ) : (
                                  <Archive className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                disabled={actionBusyId === conv.id}
                                onClick={() => setDeleteTarget(conv)}
                                title="Delete permanently"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))
            )}

            {hasMore && nextCursor !== null && (
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void fetchList(nextCursor, true)}
                className="w-full py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs text-slate-300 font-medium inline-flex items-center justify-center gap-2"
              >
                {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Load older conversations</span>
              </button>
            )}
          </div>
        </aside>

        {/* Right Detail / Thread Preview Pane */}
        <section
          className={`lg:col-span-7 xl:col-span-8 osbd-panel rounded-2xl flex flex-col overflow-hidden ${
            selectedId ? 'flex' : 'hidden lg:flex'
          } min-h-[420px] lg:min-h-0`}
        >
          {!selectedId ? (
            <div className="flex-1 flex flex-col items-center justify-center p-10 text-center space-y-2">
              <Clock className="w-9 h-9 text-slate-600" />
              <div className="text-sm font-semibold text-slate-300">
                Select a conversation to inspect or continue
              </div>
              <p className="text-xs text-slate-500 max-w-md">
                Click any item on the left to review full messages, attachments, and execution records, or reopen it directly in its original workspace.
              </p>
            </div>
          ) : loadingDetail ? (
            <div className="flex-1 flex items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
              <span>Loading conversation history…</span>
            </div>
          ) : detailError || !detail ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
              <AlertTriangle className="w-7 h-7 text-rose-400" />
              <div className="text-xs text-rose-200">{detailError || 'Conversation unavailable.'}</div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  className="lg:hidden px-3 py-1.5 rounded-lg bg-slate-800 text-xs text-white"
                >
                  Back
                </button>
                <button
                  type="button"
                  onClick={() => selectedId && void loadDetail(selectedId)}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 text-xs text-white"
                >
                  Retry
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Thread Header */}
              <div className="p-3.5 sm:p-4 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-3 bg-[#0A1020]">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => setSelectedId(null)}
                    className="lg:hidden p-1.5 rounded-lg bg-slate-800 text-slate-300 hover:text-white shrink-0"
                    aria-label="Back to history list"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display text-sm sm:text-base font-bold text-white truncate">
                        {detail.conversation.title}
                      </h3>
                      <span
                        className={`px-2 py-0.5 rounded-md border text-[10.5px] font-medium ${
                          formatStatusBadge(detail.conversation.status).classes
                        }`}
                      >
                        {formatStatusBadge(detail.conversation.status).label}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-x-2 mt-0.5">
                      <span>{activeMeta?.label}</span>
                      {detail.conversation.projectName && (
                        <>
                          <span>·</span>
                          <span>Project: {detail.conversation.projectName}</span>
                        </>
                      )}
                      {detail.conversation.model && (
                        <>
                          <span>·</span>
                          <span className="font-mono">{detail.conversation.model}</span>
                        </>
                      )}
                      {isAdmin && scope === 'team' && detail.conversation.userName && (
                        <>
                          <span>·</span>
                          <span>By {detail.conversation.userName}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {activeMeta && (
                  <button
                    type="button"
                    onClick={() => onNavigate(activeMeta.navSection, detail.conversation.id)}
                    className="px-3.5 min-h-[36px] py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors"
                  >
                    <span>Open &amp; Continue in {activeMeta.shortLabel}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Honest Unavailable Context Warning */}
              {!detail.projectAvailable && (
                <div className="mx-4 mt-3 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    The original workspace project (
                    <strong>{detail.conversation.projectName || detail.conversation.projectId}</strong>
                    ) is no longer available. Saved conversation messages remain preserved below, while missing project files cannot be fabricated.
                  </span>
                </div>
              )}

              {/* Linked Agent Mode Task Trace (if applicable) */}
              {detail.linkedTasks.length > 0 && (
                <div className="mx-4 mt-3 rounded-xl bg-[#0B1224] border border-slate-800/90 overflow-hidden shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowTaskTrace((v) => !v)}
                    className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs text-slate-200 hover:bg-slate-800/40"
                  >
                    <span className="font-medium flex items-center gap-2">
                      <Bot className="w-3.5 h-3.5 text-emerald-400" />
                      <span>
                        Agent Execution Record ({detail.linkedTasks[0].task.status} ·{' '}
                        {detail.linkedTasks[0].steps.length} steps)
                      </span>
                    </span>
                    {showTaskTrace ? (
                      <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                    )}
                  </button>
                  {showTaskTrace && (
                    <div className="px-3.5 pb-3 pt-1 border-t border-slate-800/70 space-y-2 text-xs max-h-48 overflow-y-auto">
                      {detail.linkedTasks[0].steps.map((s) => (
                        <div
                          key={s.id}
                          className="flex items-center justify-between gap-2 text-[11px] bg-slate-900/70 px-2.5 py-1.5 rounded-lg"
                        >
                          <span className="text-slate-200 truncate">
                            {s.stepOrder}. {s.title}
                          </span>
                          <span className="font-mono text-slate-400 shrink-0">{s.status}</span>
                        </div>
                      ))}
                      {detail.linkedTasks[0].toolExecutions.length > 0 && (
                        <div className="text-[11px] text-slate-400">
                          Tools used:{' '}
                          {detail.linkedTasks[0].toolExecutions
                            .map((t) => `${t.toolId} (${t.status})`)
                            .join(', ')}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Messages Viewport */}
              <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
                {detail.hasMoreMessages && (
                  <button
                    type="button"
                    disabled={loadingOlderMsgs}
                    onClick={() => void handleLoadOlderMessages()}
                    className="w-full py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs text-slate-300 inline-flex items-center justify-center gap-2"
                  >
                    {loadingOlderMsgs && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>Load older messages ({detail.totalMessages - detail.messages.length} remaining)</span>
                  </button>
                )}

                {detail.messages.length === 0 ? (
                  <div className="py-12 text-center text-xs text-slate-500">
                    No messages recorded in this session yet.
                  </div>
                ) : (
                  detail.messages.map((msg) => {
                    const isUser = msg.role === 'user';
                    return (
                      <div
                        key={msg.id}
                        className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                      >
                        <div
                          className={
                            isUser
                              ? 'max-w-[88%] rounded-2xl rounded-tr-sm px-3.5 py-2.5 bg-blue-600/90 text-white text-xs sm:text-sm'
                              : 'w-full rounded-2xl bg-[#0D1528] border border-slate-800/80 px-4 py-3 text-slate-100 text-xs sm:text-sm'
                          }
                        >
                          {msg.attachments && msg.attachments.length > 0 && (
                            <div className="mb-2 flex flex-wrap gap-2">
                              {msg.attachments.map((att) => (
                                <AuthorizedAttachmentChip key={att.id} attachment={att} />
                              ))}
                            </div>
                          )}

                          {isUser ? (
                            <p className="whitespace-pre-wrap break-words leading-relaxed">
                              {msg.content}
                            </p>
                          ) : (
                            <MarkdownRenderer content={msg.content || '(Empty response)'} />
                          )}

                          <div
                            className={`mt-2 pt-1.5 border-t flex flex-wrap items-center justify-between gap-2 text-[10.5px] ${
                              isUser
                                ? 'border-white/15 text-blue-100/80'
                                : 'border-slate-800/70 text-slate-500'
                            }`}
                          >
                            <span className="font-mono">
                              {msg.model || detail.conversation.model || activeMeta?.shortLabel}
                            </span>
                            <div className="flex items-center gap-2">
                              {msg.status === 'interrupted' && (
                                <span className="text-amber-300 font-medium">
                                  Partial (Interrupted)
                                </span>
                              )}
                              {msg.status === 'failed' && (
                                <span className="text-rose-300 font-medium">Failed</span>
                              )}
                              <span className="tabular-nums">
                                {new Date(msg.createdAt).toLocaleString()}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}
        </section>
      </div>

      {/* Permanent Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !deleting && setDeleteTarget(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[#0D1528] border border-slate-700 p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400 shrink-0">
                <Trash2 className="w-4 h-4" />
              </div>
              <div className="space-y-1">
                <h3 className="font-display text-sm font-bold text-white">
                  Permanently Delete Conversation?
                </h3>
                <p className="text-xs text-slate-400 leading-relaxed">
                  &ldquo;<span className="text-slate-200">{deleteTarget.title}</span>&rdquo; and all
                  saved messages and uploaded attachments will be permanently removed. This cannot be
                  undone.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center gap-1.5"
              >
                {deleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Delete Permanently</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
