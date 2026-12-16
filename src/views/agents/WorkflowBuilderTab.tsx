import React, { useEffect, useState } from 'react';
import { GitBranch, Play, Plus, Save, Trash2 } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import type {
  AgentProfile,
  WorkflowDefinition,
  WorkflowEdgeRecord,
  WorkflowExecutionRecord,
  WorkflowNodeRecord,
  WorkflowNodeType,
} from '../../lib/agentTypes';

const ALL_NODE_TYPES: WorkflowNodeType[] = [
  'Start',
  'Agent',
  'AI Prompt',
  'Research',
  'Browser Search',
  'File Input',
  'Data Analysis',
  'Conditional',
  'Approval',
  'Delay',
  'Document Generation',
  'Image Generation',
  'Quality Review',
  'End',
];

interface WorkflowBuilderTabProps {
  projectId: string;
  agents: AgentProfile[];
  workflows: WorkflowDefinition[];
  executions: WorkflowExecutionRecord[];
  onWorkflowsChanged: () => void;
}

export const WorkflowBuilderTab: React.FC<WorkflowBuilderTabProps> = ({
  projectId,
  agents,
  workflows,
  executions,
  onWorkflowsChanged,
}) => {
  const [selectedId, setSelectedId] = useState<string>(workflows[0]?.id || '');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [nodes, setNodes] = useState<WorkflowNodeRecord[]>([]);
  const [edges, setEdges] = useState<WorkflowEdgeRecord[]>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [connectFromId, setConnectFromId] = useState<string | null>(null);
  const [newNodeType, setNewNodeType] = useState<WorkflowNodeType>('Agent');
  const [runPrompt, setRunPrompt] = useState('');
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [latestExec, setLatestExec] = useState<WorkflowExecutionRecord | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadIntoEditor = (wf: WorkflowDefinition) => {
    setSelectedId(wf.id);
    setName(wf.name);
    setDescription(wf.description);
    setNodes(wf.nodes || []);
    setEdges(wf.edges || []);
    setSelectedNodeId(wf.nodes?.[0]?.id || null);
    setConnectFromId(null);
    setStatusMsg(null);
  };

  useEffect(() => {
    const found = workflows.find((w) => w.id === selectedId) || workflows[0];
    if (found) loadIntoEditor(found);
  }, [workflows.length]);

  const activeWorkflow = workflows.find((w) => w.id === selectedId);
  const selectedNode = nodes.find((n) => n.id === selectedNodeId) || null;

  const handleNewBlank = () => {
    const wfId = `wf-custom-${Date.now().toString().slice(-5)}`;
    setSelectedId('');
    setName('Custom Multi-Agent Pipeline');
    setDescription('Custom executable DAG workflow');
    setNodes([
      {
        id: `${wfId}-start`,
        workflowId: wfId,
        nodeType: 'Start',
        label: 'Start Pipeline',
        agentId: null,
        config: {},
        posX: 60,
        posY: 130,
      },
      {
        id: `${wfId}-agent`,
        workflowId: wfId,
        nodeType: 'Agent',
        label: 'Research & Synthesis',
        agentId: 'agent-research',
        config: { instruction: 'Gather grounded facts and summarize key takeaways.' },
        posX: 300,
        posY: 130,
      },
      {
        id: `${wfId}-end`,
        workflowId: wfId,
        nodeType: 'End',
        label: 'Complete Workflow',
        agentId: null,
        config: {},
        posX: 540,
        posY: 130,
      },
    ]);
    setEdges([
      {
        id: `e1-${Date.now()}`,
        workflowId: wfId,
        sourceNodeId: `${wfId}-start`,
        targetNodeId: `${wfId}-agent`,
        conditionLabel: null,
        conditionExpr: null,
      },
      {
        id: `e2-${Date.now()}`,
        workflowId: wfId,
        sourceNodeId: `${wfId}-agent`,
        targetNodeId: `${wfId}-end`,
        conditionLabel: null,
        conditionExpr: null,
      },
    ]);
    setSelectedNodeId(`${wfId}-agent`);
  };

  const handleAddNode = () => {
    const id = `node-${Date.now().toString().slice(-5)}`;
    const nextX = 80 + ((nodes.length * 180) % 760);
    const nextY = 70 + Math.floor((nodes.length * 180) / 760) * 110;
    const node: WorkflowNodeRecord = {
      id,
      workflowId: selectedId || 'new',
      nodeType: newNodeType,
      label: `${newNodeType} Step`,
      agentId: newNodeType === 'Agent' || newNodeType === 'Research' ? 'agent-research' : null,
      config: {},
      posX: nextX,
      posY: nextY,
    };
    setNodes((prev) => [...prev, node]);
    setSelectedNodeId(id);
  };

  const handleNodeClick = (nodeId: string) => {
    if (connectFromId && connectFromId !== nodeId) {
      const exists = edges.some((e) => e.sourceNodeId === connectFromId && e.targetNodeId === nodeId);
      if (!exists) {
        setEdges((prev) => [
          ...prev,
          {
            id: `edge-${Date.now().toString().slice(-5)}`,
            workflowId: selectedId || 'new',
            sourceNodeId: connectFromId,
            targetNodeId: nodeId,
            conditionLabel: null,
            conditionExpr: null,
          },
        ]);
      }
      setConnectFromId(null);
      return;
    }
    setSelectedNodeId(nodeId);
  };

  const handleSave = async () => {
    if (!name.trim() || nodes.length === 0) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      const isTemplate = Boolean(activeWorkflow?.isTemplate);
      const res = await apiRequest<{ workflow: WorkflowDefinition }>('/api/agents/workflows', {
        method: 'POST',
        body: {
          id: isTemplate ? undefined : selectedId || undefined,
          projectId,
          name: isTemplate ? `${name} (Custom Copy)` : name,
          description,
          nodes,
          edges,
        },
      });
      setSelectedId(res.workflow.id);
      setStatusMsg(`Saved workflow "${res.workflow.name}" (v${res.workflow.version}).`);
      onWorkflowsChanged();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setSaving(false);
    }
  };

  const handleExecute = async () => {
    if (!selectedId) {
      setStatusMsg('Save this custom workflow first before running it.');
      return;
    }
    setRunning(true);
    setStatusMsg(null);
    try {
      const res = await apiRequest<{ execution: WorkflowExecutionRecord }>(
        `/api/agents/workflows/${selectedId}/execute`,
        {
          method: 'POST',
          body: { projectId, prompt: runPrompt.trim() || description || name },
        }
      );
      setLatestExec(res.execution);
      setStatusMsg(`Workflow finished with status: ${res.execution.status}`);
      onWorkflowsChanged();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Workflow execution failed.');
    } finally {
      setRunning(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiRequest(`/api/agents/workflows/${id}`, { method: 'DELETE' });
      onWorkflowsChanged();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Cannot delete built-in template.');
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="p-4 rounded-xl bg-[#0D1528] border border-slate-800/80 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedId}
            onChange={(e) => {
              const wf = workflows.find((w) => w.id === e.target.value);
              if (wf) loadIntoEditor(wf);
            }}
            aria-label="Select workflow"
            className="bg-slate-900 border border-slate-700/80 rounded-lg px-3 py-2 text-xs text-white max-w-[280px]"
          >
            {workflows.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name} {w.isTemplate ? '(Template)' : `(v${w.version})`}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleNewBlank}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-200 hover:border-slate-600"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Workflow</span>
          </button>
          {activeWorkflow && !activeWorkflow.isTemplate && (
            <button
              type="button"
              onClick={() => handleDelete(activeWorkflow.id)}
              className="p-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 hover:bg-rose-500/20"
              aria-label="Delete workflow"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={runPrompt}
            onChange={(e) => setRunPrompt(e.target.value)}
            placeholder="Run input / objective..."
            className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white w-full sm:w-56"
          />
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-white disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{activeWorkflow?.isTemplate ? 'Save as Custom' : 'Save DAG'}</span>
          </button>
          <button
            type="button"
            disabled={running}
            onClick={handleExecute}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{running ? 'Running…' : 'Execute Workflow'}</span>
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="p-3 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-200">
          {statusMsg}
        </div>
      )}

      {/* Visual DAG Canvas + Node Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left 8 Cols: Interactive Visual Node Canvas */}
        <div className="lg:col-span-8 rounded-xl bg-[#0D1528] border border-slate-800/80 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <GitBranch className="w-4 h-4 text-blue-400" />
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="bg-transparent border-b border-slate-800 focus:border-blue-500 text-sm font-semibold text-white focus:outline-none px-1"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={newNodeType}
                onChange={(e) => setNewNodeType(e.target.value as WorkflowNodeType)}
                aria-label="Node type to add"
                className="bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-xs text-slate-200"
              >
                {ALL_NODE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleAddNode}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600/20 border border-blue-500/30 text-xs text-blue-200 hover:bg-blue-600/30"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Node</span>
              </button>
            </div>
          </div>

          {/* Scrollable Interactive DAG Graph Canvas */}
          <div className="relative w-full h-[360px] rounded-xl bg-[#070B14] border border-slate-800 overflow-auto">
            <div className="relative min-w-[1080px] h-[340px]">
              <svg className="absolute inset-0 w-full h-full pointer-events-none">
                {edges.map((e) => {
                  const src = nodes.find((n) => n.id === e.sourceNodeId);
                  const tgt = nodes.find((n) => n.id === e.targetNodeId);
                  if (!src || !tgt) return null;
                  const x1 = src.posX + 150;
                  const y1 = src.posY + 28;
                  const x2 = tgt.posX;
                  const y2 = tgt.posY + 28;
                  return (
                    <g key={e.id}>
                      <line
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        stroke="#3B82F6"
                        strokeOpacity="0.65"
                        strokeWidth="2"
                      />
                      {e.conditionLabel && (
                        <text
                          x={(x1 + x2) / 2}
                          y={(y1 + y2) / 2 - 6}
                          fill="#94A3B8"
                          fontSize="10"
                          textAnchor="middle"
                        >
                          {e.conditionLabel}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>

              {nodes.map((n) => {
                const isSelected = selectedNodeId === n.id;
                const isSource = connectFromId === n.id;
                const execState = latestExec?.nodeStates?.[n.id];
                const borderColor = isSource
                  ? 'border-amber-400'
                  : isSelected
                  ? 'border-blue-500'
                  : execState?.status === 'completed'
                  ? 'border-emerald-500/60'
                  : execState?.status === 'failed'
                  ? 'border-rose-500/60'
                  : 'border-slate-700/80';

                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => handleNodeClick(n.id)}
                    style={{ left: `${n.posX}px`, top: `${n.posY}px` }}
                    className={`absolute w-[152px] text-left p-2.5 rounded-lg bg-[#0E162B] border ${borderColor} hover:border-blue-400 transition-colors`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[10px] font-mono text-blue-300">
                      <span className="truncate">{n.nodeType}</span>
                      {execState && <span className="text-slate-400">{execState.status}</span>}
                    </div>
                    <div className="text-xs font-semibold text-white truncate mt-0.5">{n.label}</div>
                    {n.agentId && (
                      <div className="text-[10px] text-slate-400 truncate mt-0.5">{n.agentId}</div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="text-[11px] text-slate-400 flex flex-wrap items-center justify-between gap-2">
            <span>Click a node to inspect/edit or use "Connect Out" in the right panel to wire edges.</span>
            <span>Supports all 14 node types · Parallel & Conditional DAG branches</span>
          </div>
        </div>

        {/* Right 4 Cols: Selected Node Config + Execution Trace */}
        <div className="lg:col-span-4 space-y-4">
          <div className="rounded-xl bg-[#0D1528] border border-slate-800/80 p-4 space-y-3">
            <h4 className="text-xs font-semibold text-white">Node Configuration</h4>
            {!selectedNode ? (
              <p className="text-xs text-slate-500">Select a node on the canvas to configure.</p>
            ) : (
              <div className="space-y-3">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Label</label>
                  <input
                    type="text"
                    value={selectedNode.label}
                    onChange={(e) =>
                      setNodes((prev) =>
                        prev.map((n) => (n.id === selectedNode.id ? { ...n, label: e.target.value } : n))
                      )
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Assigned Agent</label>
                  <select
                    value={selectedNode.agentId || ''}
                    onChange={(e) =>
                      setNodes((prev) =>
                        prev.map((n) =>
                          n.id === selectedNode.id ? { ...n, agentId: e.target.value || null } : n
                        )
                      )
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white"
                  >
                    <option value="">None / System</option>
                    {agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">X Pos</label>
                    <input
                      type="number"
                      value={selectedNode.posX}
                      onChange={(e) =>
                        setNodes((prev) =>
                          prev.map((n) =>
                            n.id === selectedNode.id ? { ...n, posX: Number(e.target.value) } : n
                          )
                        )
                      }
                      className="w-full px-2 py-1 rounded bg-slate-900 border border-slate-800 text-xs text-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Y Pos</label>
                    <input
                      type="number"
                      value={selectedNode.posY}
                      onChange={(e) =>
                        setNodes((prev) =>
                          prev.map((n) =>
                            n.id === selectedNode.id ? { ...n, posY: Number(e.target.value) } : n
                          )
                        )
                      }
                      className="w-full px-2 py-1 rounded bg-slate-900 border border-slate-800 text-xs text-white font-mono"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Node Instruction</label>
                  <textarea
                    rows={2}
                    value={String(selectedNode.config.instruction || '')}
                    onChange={(e) =>
                      setNodes((prev) =>
                        prev.map((n) =>
                          n.id === selectedNode.id
                            ? { ...n, config: { ...n.config, instruction: e.target.value } }
                            : n
                        )
                      )
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setConnectFromId(connectFromId ? null : selectedNode.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${
                      connectFromId === selectedNode.id
                        ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                        : 'bg-slate-900 border-slate-700 text-slate-200'
                    }`}
                  >
                    {connectFromId === selectedNode.id ? 'Click Target Node…' : 'Connect Edge From Here'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNodes((prev) => prev.filter((n) => n.id !== selectedNode.id));
                      setEdges((prev) =>
                        prev.filter(
                          (e) => e.sourceNodeId !== selectedNode.id && e.targetNodeId !== selectedNode.id
                        )
                      );
                      setSelectedNodeId(null);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200"
                  >
                    Remove Node
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="rounded-xl bg-[#0D1528] border border-slate-800/80 p-4 space-y-2">
            <h4 className="text-xs font-semibold text-white">Recent Workflow Runs ({executions.length})</h4>
            <div className="space-y-1.5 max-h-44 overflow-y-auto text-[11px] font-mono">
              {executions.slice(0, 8).map((ex) => (
                <button
                  key={ex.id}
                  type="button"
                  onClick={() => setLatestExec(ex)}
                  className="w-full text-left p-2 rounded bg-slate-900/80 border border-slate-800 hover:border-slate-700 flex justify-between"
                >
                  <span className="truncate">{ex.workflowId}</span>
                  <span className="text-slate-400 shrink-0">{ex.status}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
