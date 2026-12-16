import React, { useState } from 'react';
import { Bot, History, Plus, Save, Shield } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import type { AgentProfile, AgentVersionRecord, ToolRegistryEntry } from '../../lib/agentTypes';

interface AgentDirectoryConfigTabProps {
  agents: AgentProfile[];
  tools: ToolRegistryEntry[];
  isAdmin: boolean;
  onAgentsChanged: () => void;
}

export const AgentDirectoryConfigTab: React.FC<AgentDirectoryConfigTabProps> = ({
  agents,
  tools,
  isAdmin,
  onAgentsChanged,
}) => {
  const [selectedId, setSelectedId] = useState<string>(agents[0]?.id || 'agent-master');
  const [creating, setCreating] = useState(false);
  const [versions, setVersions] = useState<AgentVersionRecord[]>([]);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const selected = agents.find((a) => a.id === selectedId) || agents[0];

  const [form, setForm] = useState({
    name: selected?.name || '',
    role: selected?.role || '',
    goal: selected?.goal || '',
    backstory: selected?.backstory || '',
    systemPrompt: selected?.systemPrompt || '',
    allowedTools: selected?.allowedTools || [],
    allowedAgents: selected?.allowedAgents || [],
    modelName: selected?.modelName || 'gemini-3.5-flash-lite',
    temperature: selected?.temperature ?? 0.3,
    maxTokens: selected?.maxTokens ?? 4096,
    executionTimeoutSec: selected?.executionTimeoutSec ?? 90,
    maxRetries: selected?.maxRetries ?? 2,
    memoryScope: selected?.memoryScope || ('project' as 'project' | 'global'),
    requireApproval: selected?.requireApproval ?? false,
    active: selected?.active ?? true,
    changeNote: '',
  });

  const selectAgent = (agent: AgentProfile) => {
    setCreating(false);
    setSelectedId(agent.id);
    setFeedback(null);
    setVersions([]);
    setForm({
      name: agent.name,
      role: agent.role,
      goal: agent.goal,
      backstory: agent.backstory,
      systemPrompt: agent.systemPrompt,
      allowedTools: agent.allowedTools,
      allowedAgents: agent.allowedAgents,
      modelName: agent.modelName,
      temperature: agent.temperature,
      maxTokens: agent.maxTokens,
      executionTimeoutSec: agent.executionTimeoutSec,
      maxRetries: agent.maxRetries,
      memoryScope: agent.memoryScope,
      requireApproval: agent.requireApproval,
      active: agent.active,
      changeNote: '',
    });
  };

  const startCreate = () => {
    setCreating(true);
    setFeedback(null);
    setVersions([]);
    setForm({
      name: '',
      role: '',
      goal: '',
      backstory: '',
      systemPrompt: '',
      allowedTools: ['knowledge_search', 'project_memory_read'],
      allowedAgents: ['agent-qa'],
      modelName: 'gemini-3.5-flash-lite',
      temperature: 0.3,
      maxTokens: 4096,
      executionTimeoutSec: 90,
      maxRetries: 2,
      memoryScope: 'project',
      requireApproval: false,
      active: true,
      changeNote: 'New custom specialist',
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      if (creating) {
        const res = await apiRequest<{ agent: AgentProfile }>('/api/agents/agents', {
          method: 'POST',
          body: form,
        });
        setCreating(false);
        setSelectedId(res.agent.id);
        setFeedback({ type: 'ok', text: `Created agent "${res.agent.name}".` });
      } else if (selected) {
        const res = await apiRequest<{ agent: AgentProfile }>(`/api/agents/agents/${selected.id}`, {
          method: 'PATCH',
          body: form,
        });
        setFeedback({ type: 'ok', text: `Saved ${res.agent.name} (v${res.agent.version}).` });
      }
      onAgentsChanged();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Save failed.' });
    } finally {
      setSaving(false);
    }
  };

  const loadVersions = async () => {
    if (!selected) return;
    const res = await apiRequest<{ versions: AgentVersionRecord[] }>(
      `/api/agents/agents/${selected.id}/versions`
    );
    setVersions(res.versions);
  };

  const toggleTool = (toolId: string) => {
    setForm((prev) => ({
      ...prev,
      allowedTools: prev.allowedTools.includes(toolId)
        ? prev.allowedTools.filter((t) => t !== toolId)
        : [...prev.allowedTools, toolId],
    }));
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Left 4 Cols: Master + 10 Specialized Agents List */}
      <div className="lg:col-span-4 rounded-xl bg-[#0D1528] border border-slate-800/80 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">Agent Team ({agents.length})</h3>
          {isAdmin && (
            <button
              type="button"
              onClick={startCreate}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Agent</span>
            </button>
          )}
        </div>

        <div className="divide-y divide-slate-800/70 max-h-[660px] overflow-y-auto">
          {agents.map((a) => {
            const active = !creating && selected?.id === a.id;
            return (
              <button
                key={a.id}
                type="button"
                onClick={() => selectAgent(a)}
                className={`w-full text-left py-3 px-2.5 rounded-lg transition-colors ${
                  active ? 'bg-blue-600/15' : 'hover:bg-slate-900/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Bot className={`w-4 h-4 shrink-0 ${a.isMaster ? 'text-blue-400' : 'text-indigo-400'}`} />
                    <span className="text-xs font-semibold text-white truncate">{a.name}</span>
                  </div>
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${a.active ? 'bg-emerald-400' : 'bg-slate-600'}`}
                  />
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5 truncate">{a.role}</div>
                <div className="mt-1 text-[10.5px] font-mono text-slate-500 tabular-nums">
                  {a.modelName} · v{a.version} · {a.stats?.totalTasks ?? 0} tasks
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Right 8 Cols: Agent Configuration Studio */}
      <div className="lg:col-span-8 rounded-xl bg-[#0D1528] border border-slate-800/80 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
          <div>
            <h3 className="text-base font-display font-bold text-white">
              {creating ? 'Create Custom Agent' : selected?.name}
            </h3>
            <p className="text-xs text-slate-400">
              {creating
                ? 'Define custom instructions, free-tier model, and tool permissions.'
                : `${selected?.role} · Version ${selected?.version}`}
            </p>
          </div>
          {!creating && selected && (
            <button
              type="button"
              onClick={loadVersions}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-200 hover:border-slate-600"
            >
              <History className="w-3.5 h-3.5" />
              <span>Version History</span>
            </button>
          )}
        </div>

        {!isAdmin && (
          <div className="p-3 rounded-lg bg-slate-900 border border-slate-800 flex items-center gap-2 text-xs text-slate-400">
            <Shield className="w-4 h-4 text-amber-400 shrink-0" />
            <span>Read-only mode: Admin or Super Admin role is required to modify agent configurations.</span>
          </div>
        )}

        {feedback && (
          <div
            className={`p-3 rounded-lg border text-xs ${
              feedback.type === 'ok'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
            }`}
          >
            {feedback.text}
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">Agent Name</label>
              <input
                type="text"
                disabled={!isAdmin}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">Role</label>
              <input
                type="text"
                disabled={!isAdmin}
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value })}
                className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1">Primary Goal</label>
            <textarea
              rows={2}
              disabled={!isAdmin}
              value={form.goal}
              onChange={(e) => setForm({ ...form, goal: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1">System Instructions</label>
            <textarea
              rows={3}
              disabled={!isAdmin}
              value={form.systemPrompt}
              onChange={(e) => setForm({ ...form, systemPrompt: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white font-mono"
            />
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Free-Tier Model
              </label>
              <select
                disabled={!isAdmin}
                value={form.modelName}
                onChange={(e) => setForm({ ...form, modelName: e.target.value })}
                className="w-full px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white"
              >
                <option value="gemini-4-hydrogen">gemini-4-hydrogen (Free)</option>
                <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (Free)</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">Temperature</label>
              <input
                type="number"
                step="0.05"
                min="0"
                max="1"
                disabled={!isAdmin}
                value={form.temperature}
                onChange={(e) => setForm({ ...form, temperature: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">Timeout (s)</label>
              <input
                type="number"
                min="10"
                max="300"
                disabled={!isAdmin}
                value={form.executionTimeoutSec}
                onChange={(e) => setForm({ ...form, executionTimeoutSec: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">Max Retries</label>
              <input
                type="number"
                min="0"
                max="5"
                disabled={!isAdmin}
                value={form.maxRetries}
                onChange={(e) => setForm({ ...form, maxRetries: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white font-mono tabular-nums"
              />
            </div>
          </div>

          {/* Allowed Tools Checkboxes */}
          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1.5">
              Authorized Tools ({form.allowedTools.length})
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto p-2.5 rounded-lg bg-slate-900/70 border border-slate-800">
              {tools.map((t) => (
                <label key={t.id} className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!isAdmin}
                    checked={form.allowedTools.includes(t.id)}
                    onChange={() => toggleTool(t.id)}
                    className="rounded border-slate-700"
                  />
                  <span className="truncate">{t.name}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-200">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                disabled={!isAdmin}
                checked={form.requireApproval}
                onChange={(e) => setForm({ ...form, requireApproval: e.target.checked })}
              />
              <span>Require Human Approval before steps</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                disabled={!isAdmin}
                checked={form.active}
                onChange={(e) => setForm({ ...form, active: e.target.checked })}
              />
              <span>Agent Active</span>
            </label>
          </div>

          {isAdmin && (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800/80">
              <input
                type="text"
                placeholder="Version change note (optional)"
                value={form.changeNote}
                onChange={(e) => setForm({ ...form, changeNote: e.target.value })}
                className="flex-1 min-w-[200px] px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white"
              />
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{creating ? 'Create Agent' : 'Save Agent Config'}</span>
              </button>
            </div>
          )}
        </form>

        {versions.length > 0 && (
          <div className="pt-3 border-t border-slate-800/80 space-y-2">
            <h4 className="text-xs font-semibold text-white">Saved Versions</h4>
            <div className="space-y-1.5 max-h-40 overflow-y-auto text-[11px] font-mono">
              {versions.map((v) => (
                <div key={v.id} className="p-2 rounded bg-slate-900 border border-slate-800 text-slate-300">
                  v{v.version} · {v.changeNote} · {new Date(v.createdAt).toLocaleString()}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
