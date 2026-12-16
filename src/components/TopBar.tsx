import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  ChevronDown,
  Lock,
  LogOut,
  Menu,
  Settings,
  Shield,
  UserCheck,
} from 'lucide-react';
import type {
  AIUsageMode,
  CostProtectionSummary,
  DashboardOverviewData,
  NavSection,
  ProviderHealth,
  SafeUser,
} from '../lib/types';

interface TopBarProps {
  activeSection: NavSection;
  aiUsageMode: AIUsageMode;
  costProtection: CostProtectionSummary | null;
  providerHealth: ProviderHealth | null;
  usage: DashboardOverviewData['usage'] | null;
  user: SafeUser | null;
  authLocked: boolean;
  onOpenMobileMenu: () => void;
  onNavigate: (section: NavSection) => void;
  onOpenAuthModal: (mode: 'signin' | 'claim' | 'invite') => void;
  onSignOut: () => void;
}

const SECTION_TITLES: Record<NavSection, { title: string; subtitle: string }> = {
  dashboard: { title: 'Dashboard', subtitle: 'One Agent. Multiple Tools. Free-First Mode Active.' },
  'agent-mode': {
    title: 'Agent Workspace',
    subtitle: 'Simple multi-agent execution: Chat, Tasks, Files & Agent Settings',
  },
  chat: { title: 'AI Chat', subtitle: 'Streaming Gemini workspace conversations (Free Tier)' },
  coding: { title: 'Coding Studio', subtitle: 'IDE workspace, code generation & browser live preview' },
  image: { title: 'Image Studio', subtitle: 'Free image analysis & prompt engineering studio' },
  video: { title: 'Video Studio', subtitle: 'Paid-only service blocked in FREE_ONLY mode' },
  'quotex-lab': {
    title: 'Quotex Research Lab',
    subtitle: 'Educational FX market analysis, indicators, backtesting & demo simulation',
  },
  history: { title: 'History', subtitle: 'Workspace conversations, reports & creations' },
  usage: { title: 'Usage & Billing', subtitle: 'Free quota safety caps, tokens & cost protection' },
  settings: { title: 'Global Settings', subtitle: 'Account preferences, FREE_ONLY lock & security' },
  'admin-panel': { title: 'Admin Panel', subtitle: 'Platform oversight, audit & error logs' },
  'admin-free-services': {
    title: 'Free Services',
    subtitle: 'Manage free-tier APIs, connection tests & cost guards',
  },
  'admin-team': { title: 'Team Management', subtitle: 'Private OSBD directory, roles & invites' },
  'admin-providers': { title: 'Provider Settings', subtitle: 'Model catalog, safety caps & rate limits' },
  'admin-analytics': { title: 'Analytics', subtitle: 'Agency-wide API utilization & module breakdown' },
};

export const TopBar: React.FC<TopBarProps> = ({
  activeSection,
  aiUsageMode,
  costProtection,
  providerHealth,
  usage,
  user,
  authLocked,
  onOpenMobileMenu,
  onNavigate,
  onOpenAuthModal,
  onSignOut,
}) => {
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);

  const notifRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (notifRef.current && !notifRef.current.contains(target)) setNotifOpen(false);
      if (profileRef.current && !profileRef.current.contains(target)) setProfileOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const meta = SECTION_TITLES[activeSection];
  const percentUsed = usage?.percentUsed ?? 0;

  return (
    <header className="sticky top-0 lg:static h-[58px] sm:h-[68px] shrink-0 bg-[#0A0F1E]/95 backdrop-blur-xl border-b border-slate-800/75 px-3 sm:px-4 lg:px-6 flex items-center justify-between gap-2 sm:gap-4 z-30">
      {/* Left: Mobile Drawer Button + Current Page Title */}
      <div className="flex items-center gap-2 sm:gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="lg:hidden min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-300 hover:text-white hover:bg-slate-800/70 shrink-0"
        >
          <Menu className="w-5 h-5" />
        </button>

        <div className="min-w-0">
          <h1 className="font-display text-[15px] sm:text-[16px] lg:text-[17px] font-bold text-white tracking-tight truncate">
            {meta.title}
          </h1>
          <p className="hidden md:block text-[12px] text-slate-400 truncate leading-tight">
            {meta.subtitle}
          </p>
        </div>
      </div>

      {/* Right Controls: Usage Meter + Notifications + Profile */}
      <div className="flex items-center gap-1.5 sm:gap-2.5 lg:gap-4 shrink-0">
        {/* Monthly Usage Indicator */}
        <button
          type="button"
          onClick={() => onNavigate('usage')}
          className="hidden xl:flex flex-col gap-1.5 min-w-[152px] text-left group px-2 py-1 rounded-lg hover:bg-slate-800/40 transition-colors"
        >
          <div className="flex items-center justify-between text-[11.5px]">
            <span className="font-medium text-slate-200 tabular-nums">
              {percentUsed}% Monthly Usage
            </span>
            <span className="text-slate-500 font-mono text-[10.5px] tabular-nums">
              {usage ? `${usage.totalRequests} req` : '0 req'}
            </span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-emerald-400 via-cyan-400 to-blue-500 transition-all duration-300"
              style={{ width: `${Math.max(percentUsed > 0 ? 4 : 0, percentUsed)}%` }}
            />
          </div>
        </button>

        {/* Notification Bell */}
        <div className="relative" ref={notifRef}>
          <button
            type="button"
            onClick={() => setNotifOpen((v) => !v)}
            aria-label="Workspace notifications"
            className="relative min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-300 hover:text-white hover:bg-slate-800/70 transition-colors"
          >
            <Bell className="w-[18px] h-[18px]" />
            {(!providerHealth?.configured ||
              costProtection?.approachingLimit ||
              costProtection?.quotaExhausted) && (
              <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-amber-400" />
            )}
          </button>

          {notifOpen && (
            <div className="fixed sm:absolute right-3 sm:right-0 top-[62px] sm:top-auto sm:mt-2 w-[calc(100vw-24px)] sm:w-80 max-w-sm rounded-2xl bg-[#0E1629] border border-slate-700/80 shadow-2xl p-3 z-50">
              <div className="text-xs font-semibold text-white pb-2 border-b border-slate-800">
                Workspace Status & Cost Protection
              </div>
              <div className="py-2.5 space-y-2.5 text-xs">
                <div className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800">
                  <div className="font-medium text-emerald-300">
                    Mode: {aiUsageMode} ($0.00 Paid Spend)
                  </div>
                  <p className="text-slate-400 mt-0.5 leading-relaxed">
                    Daily cap: {costProtection?.dailyRequestsUsed ?? 0} /{' '}
                    {costProtection?.dailyRequestLimit ?? 200} requests today. Paid models & automatic upgrades are blocked.
                  </p>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800">
                  <div className="font-medium text-slate-200">
                    Google Gemini API: {providerHealth?.status || 'Checking…'}
                  </div>
                  <p className="text-slate-400 mt-0.5 leading-relaxed">
                    {providerHealth?.message || 'Verifying server-side provider connection.'}
                  </p>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800">
                  <div className="font-medium text-slate-200">
                    Access Policy: {authLocked ? 'Private Lock Enforced' : 'Preview Session Active'}
                  </div>
                  <p className="text-slate-400 mt-0.5 leading-relaxed">
                    {authLocked
                      ? 'Invite-only OSBD team authentication is active.'
                      : 'Set an admin password in Security Settings before sharing this deployment.'}
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* User Profile & Admin Dropdown */}
        <div className="relative" ref={profileRef}>
          <button
            type="button"
            onClick={() => setProfileOpen((v) => !v)}
            className="flex items-center gap-2 sm:gap-2.5 px-1 sm:pl-1.5 sm:pr-2.5 min-h-[40px] rounded-xl hover:bg-slate-800/60 transition-colors shrink-0"
          >
            {user?.avatarUrl && !avatarFailed ? (
              <img
                src={user.avatarUrl}
                alt={user.name}
                referrerPolicy="no-referrer"
                onError={() => setAvatarFailed(true)}
                className="w-8 h-8 rounded-full object-cover border border-slate-700"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-gradient-to-br from-blue-600 to-indigo-600 flex items-center justify-center text-xs font-bold text-white border border-blue-400/30">
                {(user?.name || 'OT').slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="hidden md:block text-left leading-tight">
              <div className="text-[13px] font-semibold text-white whitespace-nowrap">
                {user?.name || 'OSBD Team'}
              </div>
              <div className="text-[11px] text-slate-400 whitespace-nowrap">
                {user?.role || 'Super Admin'}
              </div>
            </div>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 hidden sm:block" />
          </button>

          {profileOpen && (
            <div className="fixed sm:absolute right-3 sm:right-0 top-[62px] sm:top-auto sm:mt-2 w-[calc(100vw-24px)] sm:w-60 max-w-xs rounded-2xl bg-[#0E1629] border border-slate-700/80 shadow-2xl p-2 z-50">
              <div className="px-3 py-2 border-b border-slate-800/80">
                <div className="text-xs font-semibold text-white truncate">{user?.name}</div>
                <div className="text-[11px] text-slate-400 truncate">{user?.email}</div>
              </div>
              <div className="py-1 space-y-0.5 text-[13px]">
                <button
                  type="button"
                  onClick={() => {
                    onNavigate('admin-panel');
                    setProfileOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800/70"
                >
                  <Shield className="w-4 h-4 text-blue-400" />
                  <span>Admin Panel</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onNavigate('settings');
                    setProfileOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800/70"
                >
                  <Settings className="w-4 h-4 text-slate-400" />
                  <span>Workspace Settings</span>
                </button>
                {!authLocked && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenAuthModal('claim');
                      setProfileOpen(false);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-amber-300 hover:bg-amber-500/10"
                  >
                    <Lock className="w-4 h-4" />
                    <span>Set Admin Password</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onOpenAuthModal('invite');
                    setProfileOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800/70"
                >
                  <UserCheck className="w-4 h-4 text-emerald-400" />
                  <span>Accept Team Invite</span>
                </button>
                <div className="my-1 border-t border-slate-800/80" />
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen(false);
                    onSignOut();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-rose-300 hover:bg-rose-500/10"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Sign Out / Switch Account</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
