import React, { useCallback, useEffect, useState } from 'react';
import {
  Bot,
  CandlestickChart,
  ChevronLeft,
  ChevronRight,
  Code2,
  Film,
  History,
  Image as ImageIcon,
  LayoutDashboard,
  MessageSquare,
  Pin,
  Settings,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import type {
  HistoryConversationRecord,
  HistoryListResponse,
  HistoryModule,
} from '../lib/historyTypes';
import type { NavSection, SafeUser } from '../lib/types';
import { OsbdLogoMark } from './BrandMark';

interface SidebarProps {
  activeSection: NavSection;
  activeTargetId?: string;
  historyRefreshKey?: number;
  onSelect: (section: NavSection) => void;
  onOpenConversation?: (section: NavSection, conversationId: string) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  user: SafeUser | null;
}

interface NavItem {
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const MAIN_NAV: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'agent-mode', label: 'Agent Workspace', icon: Bot },
  { id: 'chat', label: 'AI Chat', icon: MessageSquare },
  { id: 'coding', label: 'Coding Studio', icon: Code2 },
  { id: 'image', label: 'Image Studio', icon: ImageIcon },
  { id: 'video', label: 'Video Studio', icon: Film },
  { id: 'quotex-lab', label: 'Quotex Research Lab', icon: CandlestickChart },
  { id: 'history', label: 'History', icon: History },
  { id: 'settings', label: 'Settings', icon: Settings },
];

function moduleToNavSection(mod: HistoryModule): NavSection {
  switch (mod) {
    case 'ai_chat':
      return 'chat';
    case 'agent_mode':
      return 'agent-mode';
    case 'coding_studio':
      return 'coding';
    case 'image_studio':
      return 'image';
    case 'video_studio':
      return 'video';
    case 'quotex_lab':
      return 'quotex-lab';
    default:
      return 'chat';
  }
}

function moduleIcon(mod: HistoryModule): React.ComponentType<{ className?: string }> {
  switch (mod) {
    case 'ai_chat':
      return MessageSquare;
    case 'agent_mode':
      return Bot;
    case 'coding_studio':
      return Code2;
    case 'image_studio':
      return ImageIcon;
    case 'video_studio':
      return Film;
    case 'quotex_lab':
      return CandlestickChart;
    default:
      return MessageSquare;
  }
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeSection,
  activeTargetId,
  historyRefreshKey = 0,
  onSelect,
  onOpenConversation,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  user,
}) => {
  const [recents, setRecents] = useState<HistoryConversationRecord[]>([]);

  const loadRecents = useCallback(async () => {
    if (!user) {
      setRecents([]);
      return;
    }
    try {
      const res = await apiRequest<HistoryListResponse>(
        '/api/history/conversations?archived=false&limit=25'
      );
      setRecents(res.conversations);
    } catch {
      // keep existing recents quietly if request fails
    }
  }, [user]);

  useEffect(() => {
    void loadRecents();
  }, [loadRecents, historyRefreshKey]);

  useEffect(() => {
    const onUpdated = () => {
      void loadRecents();
    };
    window.addEventListener('osbd-history-updated', onUpdated);
    return () => window.removeEventListener('osbd-history-updated', onUpdated);
  }, [loadRecents]);

  const handleNavClick = (id: NavSection) => {
    onSelect(id);
    onCloseMobile();
  };

  const handleRecentClick = (conv: HistoryConversationRecord) => {
    const targetSection = moduleToNavSection(conv.module);
    if (onOpenConversation) {
      onOpenConversation(targetSection, conv.id);
    } else {
      onSelect(targetSection);
    }
    onCloseMobile();
  };

  const isSettingsGroup =
    activeSection === 'settings' ||
    activeSection === 'usage' ||
    activeSection.startsWith('admin-');

  const renderNavButton = (item: NavItem, showText: boolean) => {
    const Icon = item.icon;
    const isActive =
      item.id === 'settings' ? isSettingsGroup : activeSection === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => handleNavClick(item.id)}
        title={!showText ? item.label : undefined}
        className={`w-full min-h-[40px] flex items-center gap-3 px-3 py-2 rounded-xl text-[13.5px] font-medium transition-all duration-150 whitespace-nowrap ${
          isActive
            ? 'bg-gradient-to-r from-emerald-600 to-emerald-700 text-white shadow-[0_6px_20px_rgba(16,185,129,0.28)]'
            : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60'
        } ${!showText ? 'justify-center px-2' : ''}`}
      >
        <Icon className={`w-[18px] h-[18px] shrink-0 ${isActive ? 'text-white' : 'text-slate-400'}`} />
        {showText && <span className="truncate">{item.label}</span>}
      </button>
    );
  };

  const sidebarContent = (isDrawer: boolean) => {
    const showText = isDrawer || !collapsed;
    return (
      <div className="flex flex-col h-full bg-[#0A0F1E] border-r border-slate-800/75 select-none">
        {/* Brand Section */}
        <div
          className={`flex items-center justify-between px-4 h-[58px] sm:h-[68px] border-b border-slate-800/60 shrink-0 ${
            !showText ? 'justify-center px-2' : ''
          }`}
        >
          <button
            type="button"
            onClick={() => handleNavClick('dashboard')}
            className="flex items-center gap-3 min-w-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-lg"
          >
            <OsbdLogoMark className="w-8 h-8 sm:w-9 sm:h-9 shrink-0" />
            {showText && (
              <div className="min-w-0">
                <div className="font-display font-bold text-[15px] tracking-tight text-white leading-tight truncate">
                  OSBD AI Agent
                </div>
                <div className="text-[11px] text-slate-400 leading-tight mt-0.5 truncate">
                  Intelligent Workspace
                </div>
              </div>
            )}
          </button>

          {isDrawer ? (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation menu"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/70"
            >
              <X className="w-5 h-5" />
            </button>
          ) : (
            showText && (
              <button
                type="button"
                onClick={onToggleCollapse}
                aria-label="Collapse sidebar"
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-200 hover:bg-slate-800/70 transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            )
          )}
        </div>

        {/* Navigation + Automatic ChatGPT-Style Recents List */}
        <div className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
          <nav aria-label="Main navigation" className="space-y-1">
            {MAIN_NAV.map((item) => renderNavButton(item, showText))}
          </nav>

          {showText && (
            <div className="pt-3 border-t border-slate-800/70 space-y-1.5">
              <div className="flex items-center justify-between px-2.5 pb-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Recents
                </span>
                {recents.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleNavClick('history')}
                    className="text-[11px] text-slate-400 hover:text-emerald-300 transition-colors"
                  >
                    See all
                  </button>
                )}
              </div>

              {recents.length === 0 ? (
                <div className="px-2.5 py-1.5 text-[11.5px] text-slate-500">
                  No recent conversations yet
                </div>
              ) : (
                <div className="space-y-0.5">
                  {recents.map((conv) => {
                    const targetSec = moduleToNavSection(conv.module);
                    const isActiveRecent =
                      activeTargetId === conv.id && activeSection === targetSec;
                    const Icon = conv.isPinned ? Pin : moduleIcon(conv.module);

                    return (
                      <button
                        key={conv.id}
                        type="button"
                        onClick={() => handleRecentClick(conv)}
                        title={conv.title}
                        className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left text-[12.5px] transition-colors ${
                          isActiveRecent
                            ? 'bg-slate-800/90 text-white font-medium'
                            : 'text-slate-300 hover:text-white hover:bg-slate-800/55'
                        }`}
                      >
                        <Icon
                          className={`w-3.5 h-3.5 shrink-0 ${
                            conv.isPinned
                              ? 'text-amber-400'
                              : isActiveRecent
                                ? 'text-emerald-400'
                                : 'text-slate-500'
                          }`}
                        />
                        <span className="truncate flex-1">{conv.title}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Expand button when collapsed on desktop */}
        {!isDrawer && collapsed && (
          <div className="p-3 border-t border-slate-800/60 flex justify-center">
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label="Expand sidebar"
              className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/70 transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      {/* Desktop Fixed Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 h-full transition-[width] duration-200 ${
          collapsed ? 'w-[76px]' : 'w-[244px]'
        }`}
      >
        {sidebarContent(false)}
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-sm"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 w-[264px] max-w-[82vw] h-full shadow-2xl">
            {sidebarContent(true)}
          </div>
        </div>
      )}
    </>
  );
};
