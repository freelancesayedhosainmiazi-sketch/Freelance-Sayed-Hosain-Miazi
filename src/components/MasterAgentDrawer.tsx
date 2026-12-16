import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Circle,
  Loader2,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { AgentTaskRun, NavSection } from '../lib/types';
import { AgentSparkEmblem } from './BrandMark';
import { MarkdownRenderer } from './MarkdownRenderer';

interface MasterAgentDrawerProps {
  run: AgentTaskRun | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onUpdateRun: (run: AgentTaskRun) => void;
  onNavigateArtifact: (section: NavSection, targetId?: string) => void;
}

export const MasterAgentDrawer: React.FC<MasterAgentDrawerProps> = ({
  run,
  loading,
  error,
  onClose,
  onUpdateRun,
  onNavigateArtifact,
}) => {
  const [approving, setApproving] = useState(false);

  if (!run && !loading && !error) return null;

  const handleDecision = async (approved: boolean) => {
    if (!run) return;
    setApproving(true);
    try {
      const res = await apiRequest<{ run: AgentTaskRun }>(`/api/agent/runs/${run.id}/approve`, {
        method: 'POST',
        body: { approved },
      });
      onUpdateRun(res.run);
    } finally {
      setApproving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm">
      <div className="w-full max-w-xl h-full bg-[#0B1224] border-l border-slate-700/80 shadow-2xl flex flex-col">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <AgentSparkEmblem className="w-8 h-8" />
            <div>
              <h2 className="font-display font-bold text-sm text-white">OSBD Master Agent</h2>
              <p className="text-xs text-slate-400">
                Modular Task Planner & Authorized Tool Orchestrator
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Master Agent drawer"
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {loading && (
            <div className="p-6 rounded-2xl bg-slate-900/80 border border-slate-800 flex flex-col items-center text-center gap-3">
              <Loader2 className="w-7 h-7 text-blue-400 animate-spin" />
              <div>
                <div className="text-sm font-semibold text-white">
                  Planning & executing task via Google Gemini…
                </div>
                <p className="text-xs text-slate-400 mt-1">
                  Classifying request, selecting tools, and verifying backend execution.
                </p>
              </div>
            </div>
          )}

          {error && (
            <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 flex items-start gap-3 text-sm text-rose-200">
              <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold text-rose-100">Master Agent Execution Halted</div>
                <p className="text-xs mt-1 leading-relaxed text-rose-200/90">{error}</p>
              </div>
            </div>
          )}

          {run && (
            <>
              {/* Task Summary */}
              <div className="p-4 rounded-2xl bg-slate-900/75 border border-slate-800 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs text-slate-400">
                  <span>Task Prompt · Category: {run.category}</span>
                  <span className="font-mono">{run.model}</span>
                </div>
                <p className="text-sm text-white font-medium break-words">{run.prompt}</p>
              </div>

              {/* Execution Plan */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold text-slate-300">Execution Plan</h3>
                <div className="space-y-2">
                  {run.plan.map((step, index) => (
                    <div
                      key={step.id}
                      className="p-3.5 rounded-xl bg-[#0F182D] border border-slate-800/90 flex items-start gap-3"
                    >
                      <div className="mt-0.5 shrink-0">
                        {step.status === 'completed' ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                        ) : step.status === 'awaiting_approval' ? (
                          <ShieldAlert className="w-4 h-4 text-amber-400" />
                        ) : step.status === 'rejected' || step.status === 'failed' ? (
                          <XCircle className="w-4 h-4 text-rose-400" />
                        ) : (
                          <Circle className="w-4 h-4 text-slate-500" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="text-[13px] font-medium text-white">
                            {index + 1}. {step.title}
                          </span>
                          <span className="text-[11px] font-mono text-blue-300 shrink-0">{step.tool}</span>
                        </div>
                        {step.detail && (
                          <p className="text-xs text-slate-400 mt-1 break-words">{step.detail}</p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Approval Gate for Consequential Actions */}
              {run.status === 'awaiting_approval' && run.pendingApproval && (
                <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/35 space-y-3">
                  <div className="flex items-start gap-3">
                    <ShieldAlert className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                    <div>
                      <h4 className="text-sm font-semibold text-amber-100">
                        Operator Approval Required
                      </h4>
                      <p className="text-xs text-amber-200/85 mt-1 leading-relaxed">
                        {run.pendingApproval.consequence}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    <button
                      type="button"
                      disabled={approving}
                      onClick={() => handleDecision(true)}
                      className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold transition-colors disabled:opacity-50"
                    >
                      Approve Action
                    </button>
                    <button
                      type="button"
                      disabled={approving}
                      onClick={() => handleDecision(false)}
                      className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition-colors disabled:opacity-50"
                    >
                      Decline & Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* Final Verified Result */}
              {run.finalResult && (
                <div className="p-4 rounded-2xl bg-slate-900/80 border border-slate-800 space-y-3">
                  <div className="text-xs font-semibold text-emerald-400">
                    Verified Result
                  </div>
                  <MarkdownRenderer content={run.finalResult} />
                </div>
              )}

              {/* Artifact Navigation */}
              {run.artifacts && (
                <div className="flex flex-wrap gap-2.5">
                  {run.artifacts.conversationId && (
                    <button
                      type="button"
                      onClick={() => {
                        onNavigateArtifact('chat', run.artifacts?.conversationId);
                        onClose();
                      }}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors"
                    >
                      <span>Open in AI Chat</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {run.artifacts.projectId && (
                    <button
                      type="button"
                      onClick={() => {
                        onNavigateArtifact('coding', run.artifacts?.projectId);
                        onClose();
                      }}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors"
                    >
                      <span>Open in Coding Studio</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {run.artifacts.reportId && (
                    <button
                      type="button"
                      onClick={() => {
                        onNavigateArtifact('history');
                        onClose();
                      }}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors"
                    >
                      <span>View in History</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
