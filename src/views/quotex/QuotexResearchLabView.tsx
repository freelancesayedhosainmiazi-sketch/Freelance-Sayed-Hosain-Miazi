import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BookOpen,
  CandlestickChart,
  Database,
  Eye,
  FlaskConical,
  LayoutDashboard,
  Shield,
  Sliders,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import type {
  HistoryConversationDetailResponse,
  HistoryMessageRecord,
} from '../../lib/historyTypes';
import type { SafeUser } from '../../lib/types';
import type { ImageAnalysisRecord, QuotexDashboardOverview } from '../../lib/quotexTypes';
import { ResearchDashboardTab } from './ResearchDashboardTab';
import { MultiPairMonitorTab } from './MultiPairMonitorTab';
import { MarketDataCenterTab } from './MarketDataCenterTab';
import { ChartVisionStudioTab } from './ChartVisionStudioTab';
import { BacktestingLabTab } from './BacktestingLabTab';
import { DemoSimulationTab } from './DemoSimulationTab';
import { ResearchJournalReportsTab } from './ResearchJournalReportsTab';
import { QuotexAdminTab } from './QuotexAdminTab';

type QuotexTab =
  | 'dashboard'
  | 'monitor'
  | 'data'
  | 'vision'
  | 'backtest'
  | 'simulation'
  | 'journal'
  | 'admin';

interface QuotexResearchLabViewProps {
  user: SafeUser | null;
  selectedModel: string;
  initialConversationId?: string;
  restoreNonce?: number;
  onWorkspaceMutated: () => void;
}

export const QuotexResearchLabView: React.FC<QuotexResearchLabViewProps> = ({
  user,
  selectedModel,
  initialConversationId,
  restoreNonce,
  onWorkspaceMutated,
}) => {
  const [activeTab, setActiveTab] = useState<QuotexTab>('dashboard');
  const [overview, setOverview] = useState<QuotexDashboardOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedSymbol, setSelectedSymbol] = useState('EUR/USD');
  const [pendingJournalDraft, setPendingJournalDraft] = useState<ImageAnalysisRecord | null>(null);
  const [restoredConvId, setRestoredConvId] = useState<string | null>(null);
  const [restoredMessages, setRestoredMessages] = useState<HistoryMessageRecord[]>([]);
  const [restoredTimeframe, setRestoredTimeframe] = useState<string>('');
  const [restoredAnalysisId, setRestoredAnalysisId] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<QuotexDashboardOverview>('/api/quotex/overview');
      setOverview(res);
      if (res.pairs.length > 0 && !res.pairs.some((p) => p.symbol === selectedSymbol)) {
        setSelectedSymbol(res.pairs[0].symbol);
      }
    } catch {
      // handled gracefully by empty/null state
    } finally {
      setLoading(false);
    }
  }, [selectedSymbol]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (!initialConversationId) return;
    let cancelled = false;
    apiRequest<HistoryConversationDetailResponse>(
      `/api/history/conversations/${initialConversationId}?msgLimit=60`
    )
      .then((res) => {
        if (cancelled) return;
        const meta = res.conversation.metadata || {};
        const targetTab = meta.tab === 'vision' ? 'vision' : 'monitor';
        setActiveTab(targetTab);
        setRestoredConvId(res.conversation.id);
        setRestoredMessages(res.messages);
        if (typeof meta.symbol === 'string' && meta.symbol.includes('/')) {
          setSelectedSymbol(meta.symbol);
        }
        if (typeof meta.timeframe === 'string') {
          setRestoredTimeframe(meta.timeframe);
        }
        if (typeof meta.analysisId === 'string') {
          setRestoredAnalysisId(meta.analysisId);
        } else {
          setRestoredAnalysisId(null);
        }
      })
      .catch(() => {
        // leave current state intact
      });
    return () => {
      cancelled = true;
    };
  }, [initialConversationId, restoreNonce]);

  const handleDataMutated = () => {
    void loadOverview();
    onWorkspaceMutated();
    window.dispatchEvent(new CustomEvent('osbd-history-updated'));
  };

  const tabs: Array<{ id: QuotexTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'dashboard', label: 'Research Dashboard', icon: LayoutDashboard },
    { id: 'monitor', label: '5-Pair Monitor & Charts', icon: CandlestickChart },
    { id: 'data', label: 'Market Data Center', icon: Database },
    { id: 'vision', label: 'Chart Vision', icon: Eye },
    { id: 'backtest', label: 'Backtesting Lab', icon: FlaskConical },
    { id: 'simulation', label: 'Demo Simulation', icon: Activity },
    { id: 'journal', label: 'Journal & Reports', icon: BookOpen },
    { id: 'admin', label: 'Lab Admin', icon: Sliders },
  ];

  return (
    <div className="space-y-4 pb-6">
      {/* Persistent Educational Scope & Safety Notice */}
      <div className="rounded-2xl bg-[#0D1528] border border-indigo-500/30 px-4 py-2.5 flex flex-col md:flex-row md:items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-indigo-200">
          <Shield className="w-4 h-4 text-indigo-400 shrink-0" />
          <span>
            <strong>Quotex Research Lab</strong> — Strictly educational historical analysis, indicator math &amp; virtual simulation. No BUY/SELL signals, no broker execution, no Quotex credential access.
          </span>
        </div>
        <span className="font-mono text-[11px] text-emerald-300 shrink-0">
          FREE_ONLY · $0.00 Paid API Spend
        </span>
      </div>

      {/* Responsive Sub-Module Navigation */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`min-h-[40px] px-3 py-2 rounded-xl text-xs font-medium flex items-center gap-2 whitespace-nowrap shrink-0 transition-all ${
                active
                  ? 'bg-gradient-to-r from-[#2563EB] to-[#4F46E5] text-white shadow-[0_4px_16px_rgba(37,99,235,0.3)]'
                  : 'bg-[#0D1528] text-slate-400 hover:text-white border border-slate-800/80'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Active Sub-View */}
      {activeTab === 'dashboard' && (
        <ResearchDashboardTab
          overview={overview}
          loading={loading}
          onRefresh={() => void loadOverview()}
          onInspectPair={(sym) => {
            setSelectedSymbol(sym);
            setActiveTab('monitor');
          }}
          onSwitchTab={(tab) => setActiveTab(tab)}
        />
      )}

      {activeTab === 'monitor' && (
        <MultiPairMonitorTab
          pairs={overview?.pairs || []}
          selectedSymbol={selectedSymbol}
          selectedModel={selectedModel}
          initialConversationId={restoredConvId}
          restoredMessages={restoredMessages}
          restoredTimeframe={restoredTimeframe}
          onSelectSymbol={setSelectedSymbol}
          onDataMutated={handleDataMutated}
        />
      )}

      {activeTab === 'data' && <MarketDataCenterTab onDataMutated={handleDataMutated} />}

      {activeTab === 'vision' && (
        <ChartVisionStudioTab
          selectedModel={selectedModel}
          initialConversationId={restoredConvId}
          restoredMessages={restoredMessages}
          restoredAnalysisId={restoredAnalysisId}
          onSaveToJournal={(img) => {
            setPendingJournalDraft(img);
            setActiveTab('journal');
          }}
          onDataMutated={handleDataMutated}
        />
      )}

      {activeTab === 'backtest' && <BacktestingLabTab onDataMutated={handleDataMutated} />}

      {activeTab === 'simulation' && <DemoSimulationTab onDataMutated={handleDataMutated} />}

      {activeTab === 'journal' && (
        <ResearchJournalReportsTab
          pendingJournalDraft={pendingJournalDraft}
          onClearDraft={() => setPendingJournalDraft(null)}
          onDataMutated={handleDataMutated}
        />
      )}

      {activeTab === 'admin' && (
        <QuotexAdminTab
          user={user}
          pairs={overview?.pairs || []}
          worker={overview?.worker || null}
          onDataMutated={handleDataMutated}
        />
      )}
    </div>
  );
};
