import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest, setAuthToken, setUnauthorizedHandler } from './lib/api';
import type {
  AIModelConfig,
  AIUsageMode,
  CostProtectionSummary,
  DashboardOverviewData,
  NavSection,
  ProviderHealth,
  SafeUser,
} from './lib/types';
import { AuthModal } from './components/AuthModal';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { AiChatView } from './views/AiChatView';
import { CodingStudioView } from './views/CodingStudioView';
import { DashboardView } from './views/DashboardView';
import { HistoryView } from './views/HistoryView';
import { ImageStudioView } from './views/ImageStudioView';
import { SettingsView } from './views/SettingsView';
import { VideoStudioView } from './views/VideoStudioView';
import { QuotexResearchLabView } from './views/quotex/QuotexResearchLabView';
import { AgentModeView } from './views/agents/AgentModeView';

export default function App() {
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<SafeUser | null>(null);
  const [authLocked, setAuthLocked] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'signin' | 'claim' | 'invite' | null>(null);

  const [activeSection, setActiveSection] = useState<NavSection>('dashboard');
  const [activeTargetId, setActiveTargetId] = useState<string | undefined>(undefined);
  const [navigationNonce, setNavigationNonce] = useState(0);
  const [historyRefreshKey, setHistoryRefreshKey] = useState(0);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [aiUsageMode, setAiUsageMode] = useState<AIUsageMode>('FREE_ONLY');
  const [costProtection, setCostProtection] = useState<CostProtectionSummary | null>(null);
  const [models, setModels] = useState<AIModelConfig[]>([]);
  const [selectedModel, setSelectedModel] = useState<string>('gemini-3.5-flash-lite');
  const [providerHealth, setProviderHealth] = useState<ProviderHealth | null>(null);
  const [overview, setOverview] = useState<DashboardOverviewData | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(true);

  const loadWorkspaceData = useCallback(async () => {
    setOverviewLoading(true);
    try {
      const [modelsRes, overviewRes] = await Promise.all([
        apiRequest<{
          aiUsageMode: AIUsageMode;
          provider: ProviderHealth;
          defaultTextModel: string;
          models: AIModelConfig[];
          costProtection: CostProtectionSummary;
        }>('/api/models'),
        apiRequest<DashboardOverviewData>('/api/dashboard/overview'),
      ]);
      setAiUsageMode(modelsRes.aiUsageMode || 'FREE_ONLY');
      setCostProtection(modelsRes.costProtection || overviewRes.costProtection || null);
      setModels(modelsRes.models);
      setProviderHealth(modelsRes.provider);
      setOverview(overviewRes);
      setHistoryRefreshKey((k) => k + 1);
      setSelectedModel((prev) =>
        modelsRes.models.some(
          (m) =>
            m.id === prev &&
            m.enabled &&
            m.modality === 'text' &&
            (modelsRes.aiUsageMode !== 'FREE_ONLY' || m.tier === 'free')
        )
          ? prev
          : modelsRes.defaultTextModel
      );
    } catch {
      // Session may be unauthenticated
    } finally {
      setOverviewLoading(false);
    }
  }, []);

  // Bootstrap workspace session on load
  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const health = await apiRequest<{
          authLocked: boolean;
          provider: ProviderHealth;
        }>('/api/health');
        if (cancelled) return;
        setAuthLocked(health.authLocked);
        setProviderHealth(health.provider);

        if (!health.authLocked) {
          const session = await apiRequest<{ token: string; user: SafeUser }>(
            '/api/auth/preview-session',
            { method: 'POST' }
          );
          if (cancelled) return;
          setAuthToken(session.token);
          setUser(session.user);
          await loadWorkspaceData();
        } else {
          setAuthModalMode('signin');
        }
      } catch {
        setAuthModalMode('signin');
      } finally {
        if (!cancelled) setBooting(false);
      }
    }
    init();
    return () => {
      cancelled = true;
    };
  }, [loadWorkspaceData]);

  // Transparently refresh preview session on 401, or open Sign-In modal when locked
  useEffect(() => {
    setUnauthorizedHandler(async () => {
      try {
        const health = await apiRequest<{ authLocked: boolean; provider: ProviderHealth }>(
          '/api/health'
        );
        setAuthLocked(health.authLocked);
        setProviderHealth(health.provider);
        if (!health.authLocked) {
          const session = await apiRequest<{ token: string; user: SafeUser }>(
            '/api/auth/preview-session',
            { method: 'POST' }
          );
          setAuthToken(session.token);
          setUser(session.user);
          return true;
        }
      } catch {
        // fall through to sign-in prompt
      }
      setAuthToken(null);
      setUser(null);
      setAuthModalMode('signin');
      return false;
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  const handleNavigate = (section: NavSection, targetId?: string) => {
    setActiveSection(section);
    setActiveTargetId(targetId);
    setNavigationNonce((n) => n + 1);
  };

  const handleSignOut = () => {
    setAuthToken(null);
    setUser(null);
    setAuthModalMode(authLocked ? 'signin' : 'claim');
  };

  const handleAuthSuccess = async (authedUser: SafeUser, locked: boolean) => {
    setUser(authedUser);
    setAuthLocked(locked);
    setAuthModalMode(null);
    await loadWorkspaceData();
  };

  if (booting) {
    return (
      <div className="min-h-[100dvh] w-full osbd-canvas-bg flex items-center justify-center px-4">
        <div className="text-center space-y-2">
          <div className="font-display text-lg font-bold text-white">OSBD AI Agent</div>
          <div className="text-xs text-slate-400">Initializing private workspace…</div>
        </div>
      </div>
    );
  }

  const isChatView = activeSection === 'chat';

  return (
    <div
      className={`w-full overflow-x-hidden flex osbd-canvas-bg text-slate-100 ${
        isChatView ? 'h-[100dvh] overflow-hidden' : 'min-h-[100dvh] lg:h-[100dvh] lg:overflow-hidden'
      }`}
    >
      {/* Left Navigation Sidebar */}
      <Sidebar
        activeSection={activeSection}
        activeTargetId={activeTargetId}
        historyRefreshKey={historyRefreshKey}
        onSelect={(sec) => handleNavigate(sec)}
        onOpenConversation={(sec, convId) => handleNavigate(sec, convId)}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((v) => !v)}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        user={user}
      />

      {/* Right Main Workspace Column */}
      <div
        className={`flex-1 flex flex-col min-w-0 ${
          isChatView
            ? 'h-full min-h-0 overflow-hidden'
            : 'min-h-[100dvh] lg:min-h-0 lg:h-full lg:overflow-hidden'
        }`}
      >
        <TopBar
          activeSection={activeSection}
          aiUsageMode={aiUsageMode}
          costProtection={costProtection}
          providerHealth={providerHealth}
          usage={overview?.usage || null}
          user={user}
          authLocked={authLocked}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onNavigate={(sec) => handleNavigate(sec)}
          onOpenAuthModal={(mode) => setAuthModalMode(mode)}
          onSignOut={handleSignOut}
        />

        <main
          className={`flex-1 ${
            isChatView
              ? 'min-h-0 overflow-hidden p-2 sm:p-4 lg:px-6 lg:py-5'
              : 'lg:overflow-y-auto px-3 sm:px-5 sm:py-5 py-3.5 lg:px-7 lg:py-6'
          }`}
        >
          <div
            className={`max-w-[1440px] mx-auto w-full ${
              isChatView ? 'h-full min-h-0' : 'lg:h-full'
            }`}
          >
            {activeSection === 'dashboard' && (
              <DashboardView
                overview={overview}
                loading={overviewLoading}
                user={user}
                onNavigate={handleNavigate}
              />
            )}

            {activeSection === 'agent-mode' && (
              <AgentModeView
                user={user}
                models={models}
                aiUsageMode={aiUsageMode}
                selectedModel={selectedModel}
                onSelectModel={setSelectedModel}
                initialConversationId={activeTargetId}
                restoreNonce={navigationNonce}
                onWorkspaceMutated={loadWorkspaceData}
              />
            )}

            {activeSection === 'chat' && (
              <AiChatView
                models={models}
                aiUsageMode={aiUsageMode}
                selectedModel={selectedModel}
                onSelectModel={setSelectedModel}
                providerHealth={providerHealth}
                initialConversationId={activeTargetId}
                restoreNonce={navigationNonce}
                onDataMutated={loadWorkspaceData}
              />
            )}

            {activeSection === 'coding' && (
              <CodingStudioView
                selectedModel={selectedModel}
                initialProjectId={
                  activeTargetId && activeTargetId.startsWith('proj-') ? activeTargetId : undefined
                }
                initialConversationId={
                  activeTargetId && !activeTargetId.startsWith('proj-') ? activeTargetId : undefined
                }
                restoreNonce={navigationNonce}
                onDataMutated={loadWorkspaceData}
              />
            )}

            {activeSection === 'image' && (
              <ImageStudioView
                aiUsageMode={aiUsageMode}
                selectedModel={selectedModel}
                models={models}
                initialImageId={
                  activeTargetId && activeTargetId.startsWith('img-') ? activeTargetId : undefined
                }
                initialConversationId={
                  activeTargetId && !activeTargetId.startsWith('img-') ? activeTargetId : undefined
                }
                restoreNonce={navigationNonce}
                onDataMutated={loadWorkspaceData}
              />
            )}

            {activeSection === 'video' && (
              <VideoStudioView
                aiUsageMode={aiUsageMode}
                initialConversationId={activeTargetId}
                restoreNonce={navigationNonce}
                onDataMutated={loadWorkspaceData}
              />
            )}

            {activeSection === 'quotex-lab' && (
              <QuotexResearchLabView
                user={user}
                selectedModel={selectedModel}
                initialConversationId={activeTargetId}
                restoreNonce={navigationNonce}
                onWorkspaceMutated={loadWorkspaceData}
              />
            )}

            {activeSection === 'history' && (
              <HistoryView user={user} onNavigate={handleNavigate} />
            )}

            {(activeSection === 'settings' ||
              activeSection === 'usage' ||
              activeSection === 'admin-panel' ||
              activeSection === 'admin-free-services' ||
              activeSection === 'admin-team' ||
              activeSection === 'admin-providers' ||
              activeSection === 'admin-analytics') && (
              <SettingsView
                user={user}
                aiUsageMode={aiUsageMode}
                models={models}
                selectedModel={selectedModel}
                onSelectModel={setSelectedModel}
                providerHealth={providerHealth}
                overview={overview}
                activeSection={activeSection}
                authLocked={authLocked}
                onOpenAuthModal={(mode) => setAuthModalMode(mode)}
                onNavigate={handleNavigate}
                onDataMutated={loadWorkspaceData}
              />
            )}
          </div>
        </main>
      </div>

      {/* Auth Modal */}
      {authModalMode && (
        <AuthModal
          mode={authModalMode}
          authLocked={authLocked}
          dismissible={Boolean(user)}
          onClose={() => setAuthModalMode(null)}
          onSuccess={handleAuthSuccess}
        />
      )}
    </div>
  );
}
