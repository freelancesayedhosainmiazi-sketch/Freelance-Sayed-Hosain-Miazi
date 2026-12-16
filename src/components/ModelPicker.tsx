import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronUp, Lock } from 'lucide-react';
import type { AIModelConfig, AIUsageMode } from '../lib/types';

interface ModelPickerProps {
  models: AIModelConfig[];
  selectedModel: string;
  onSelectModel: (modelId: string) => void;
  aiUsageMode?: AIUsageMode;
  compact?: boolean;
}

export const ModelPicker: React.FC<ModelPickerProps> = ({
  models,
  selectedModel,
  onSelectModel,
  aiUsageMode = 'FREE_ONLY',
  compact = false,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  const textModels = models.filter((m) => m.modality === 'text');
  const current =
    textModels.find((m) => m.id === selectedModel) || textModels[0] || models[0];

  if (textModels.length === 0) return null;

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Select AI model"
        className={`inline-flex items-center gap-1 sm:gap-1.5 rounded-xl border border-slate-700/70 bg-slate-900/80 hover:bg-slate-800 hover:border-slate-600 text-slate-200 transition-colors whitespace-nowrap min-h-[36px] ${
          compact ? 'px-2 sm:px-2.5 py-1.5 text-[11.5px]' : 'px-2.5 sm:px-3 py-1.5 text-xs'
        }`}
      >
        <span className="max-w-[88px] sm:max-w-[160px] truncate font-medium">
          {current?.shortLabel || current?.displayName || selectedModel}
        </span>
        <ChevronUp
          className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div className="absolute right-0 bottom-full mb-2 w-[236px] max-w-[calc(100vw-92px)] sm:w-72 sm:max-w-none rounded-2xl bg-[#0D1528] border border-slate-700/85 shadow-2xl p-1.5 z-50">
          <div className="px-2.5 py-1.5 text-[11px] font-medium text-slate-400 flex items-center justify-between gap-2 border-b border-slate-800/80 mb-1">
            <span className="truncate">Select Model</span>
            <span className="font-mono text-emerald-300 text-[10px] shrink-0">
              {aiUsageMode === 'FREE_ONLY' ? 'FREE_ONLY' : 'Standard'}
            </span>
          </div>

          <div className="space-y-0.5 max-h-60 overflow-y-auto">
            {textModels.map((m) => {
              const isSelected = m.id === selectedModel;
              const isBlocked =
                !m.enabled || (aiUsageMode === 'FREE_ONLY' && m.tier === 'paid');
              return (
                <button
                  key={m.id}
                  type="button"
                  disabled={isBlocked}
                  onClick={() => {
                    if (isBlocked) return;
                    onSelectModel(m.id);
                    setOpen(false);
                  }}
                  className={`w-full text-left px-2.5 py-2 rounded-xl flex items-start justify-between gap-2 transition-colors ${
                    isBlocked
                      ? 'opacity-45 cursor-not-allowed'
                      : isSelected
                        ? 'bg-blue-600/20 text-white'
                        : 'hover:bg-slate-800/75 text-slate-200'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate">{m.displayName}</div>
                    <div className="text-[11px] text-slate-400 truncate mt-0.5">
                      {m.tier === 'paid' ? 'Paid model (blocked)' : m.description}
                    </div>
                  </div>
                  <div className="shrink-0 mt-0.5">
                    {isBlocked ? (
                      <Lock className="w-3.5 h-3.5 text-amber-400" />
                    ) : isSelected ? (
                      <Check className="w-3.5 h-3.5 text-blue-400" />
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
