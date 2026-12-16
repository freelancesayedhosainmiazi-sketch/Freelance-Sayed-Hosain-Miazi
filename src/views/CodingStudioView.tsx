import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Code2,
  Download,
  Eye,
  FileCode2,
  FolderPlus,
  Loader2,
  Play,
  Plus,
  Save,
  Sparkles,
  Terminal,
  Trash2,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import type {
  HistoryConversationDetailResponse,
  HistoryMessageRecord,
} from '../lib/historyTypes';
import type { CodingProject, ProjectFile } from '../lib/types';
import { MarkdownRenderer } from '../components/MarkdownRenderer';

interface CodingStudioViewProps {
  selectedModel: string;
  initialProjectId?: string;
  initialConversationId?: string;
  restoreNonce?: number;
  onDataMutated: () => void;
}

export const CodingStudioView: React.FC<CodingStudioViewProps> = ({
  selectedModel,
  initialProjectId,
  initialConversationId,
  restoreNonce,
  onDataMutated,
}) => {
  const [projects, setProjects] = useState<CodingProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>('');
  const [activeFilePath, setActiveFilePath] = useState<string>('');
  const [centerMode, setCenterMode] = useState<'editor' | 'preview'>('editor');
  const [aiAction, setAiAction] = useState<'generate' | 'debug' | 'refactor' | 'explain'>('generate');
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(
    initialConversationId || null
  );
  const [aiHistoryMessages, setAiHistoryMessages] = useState<HistoryMessageRecord[]>([]);
  const [projectUnavailableNotice, setProjectUnavailableNotice] = useState<string | null>(null);
  const [aiResponse, setAiResponse] = useState<{
    explanation: string;
    suggestedFiles: Array<{ path: string; language: string; content: string }>;
  } | null>(null);
  const [terminalLogs, setTerminalLogs] = useState<string[]>([
    'OSBD Coding Studio initialized.',
    'Sandbox Note: HTML/CSS/JS live preview runs in an isolated browser iframe. Server-side Node/Python container execution is not configured in this environment.',
  ]);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');
  const [newFileOpen, setNewFileOpen] = useState(false);
  const [newFileName, setNewFileName] = useState('');
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  const appendLog = (line: string) => {
    const ts = new Date().toLocaleTimeString([], { hour12: false });
    setTerminalLogs((prev) => [...prev.slice(-30), `[${ts}] ${line}`]);
  };

  const loadProjects = async () => {
    try {
      const res = await apiRequest<{ projects: CodingProject[] }>('/api/projects');
      setProjects(res.projects);
      const initial =
        res.projects.find((p) => p.id === initialProjectId) || res.projects[0];
      if (initial) {
        setActiveProjectId((prev) => prev || initial.id);
        setActiveFilePath((prev) => prev || initial.files[0]?.path || '');
      }
    } catch (err) {
      appendLog(`Error loading projects: ${(err as Error).message}`);
    }
  };

  useEffect(() => {
    void loadProjects();
  }, [initialProjectId]);

  useEffect(() => {
    if (!initialConversationId) return;
    let cancelled = false;
    apiRequest<HistoryConversationDetailResponse>(
      `/api/history/conversations/${initialConversationId}?msgLimit=60`
    )
      .then((res) => {
        if (cancelled) return;
        setConversationId(res.conversation.id);
        setAiHistoryMessages(res.messages);
        if (res.conversation.projectId) {
          if (res.projectAvailable) {
            setActiveProjectId(res.conversation.projectId);
            setProjectUnavailableNotice(null);
            const activeMetaPath =
              typeof res.conversation.metadata?.activeFilePath === 'string'
                ? res.conversation.metadata.activeFilePath
                : '';
            if (activeMetaPath) setActiveFilePath(activeMetaPath);
          } else {
            const msg = `Referenced coding project "${res.conversation.projectName || res.conversation.projectId}" is no longer available in this workspace. Showing archived AI history.`;
            setProjectUnavailableNotice(msg);
            appendLog(msg);
          }
        } else {
          setProjectUnavailableNotice(null);
        }
        const lastAssistant = [...res.messages]
          .reverse()
          .find((m) => m.role === 'assistant');
        if (lastAssistant) {
          setAiResponse({
            explanation: lastAssistant.content,
            suggestedFiles: [],
          });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          appendLog(
            `Failed to restore coding history: ${err instanceof Error ? err.message : 'Unknown error'}`
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [initialConversationId, restoreNonce]);

  const activeProject = projects.find((p) => p.id === activeProjectId) || null;
  const activeFile = activeProject?.files.find((f) => f.path === activeFilePath) || null;

  const updateActiveFileContent = (nextContent: string) => {
    if (!activeProject || !activeFile) return;
    setProjects((prev) =>
      prev.map((p) =>
        p.id === activeProject.id
          ? {
              ...p,
              files: p.files.map((f) =>
                f.path === activeFile.path ? { ...f, content: nextContent } : f
              ),
            }
          : p
      )
    );
    setDirty(true);
  };

  const persistFiles = async (project: CodingProject, filesToSave: ProjectFile[]) => {
    setSaving(true);
    try {
      const res = await apiRequest<{ project: CodingProject }>(
        `/api/projects/${project.id}/files`,
        {
          method: 'PUT',
          body: { files: filesToSave },
        }
      );
      setProjects((prev) => prev.map((p) => (p.id === res.project.id ? res.project : p)));
      setDirty(false);
      appendLog(`Saved ${filesToSave.length} file(s) in "${project.name}".`);
    } catch (err) {
      appendLog(`Save failed: ${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProjectName.trim()) return;
    try {
      const res = await apiRequest<{ project: CodingProject }>('/api/projects', {
        method: 'POST',
        body: { name: newProjectName.trim(), framework: 'HTML / CSS / JS' },
      });
      setProjects((prev) => [res.project, ...prev]);
      setActiveProjectId(res.project.id);
      setActiveFilePath(res.project.files[0]?.path || '');
      setNewProjectName('');
      setNewProjectOpen(false);
      appendLog(`Created workspace project "${res.project.name}".`);
      onDataMutated();
    } catch (err) {
      appendLog(`Create project failed: ${(err as Error).message}`);
    }
  };

  const handleAddFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !newFileName.trim()) return;
    const cleanPath = newFileName.trim().replace(/^\/+/, '').replace(/\.\./g, '');
    if (!cleanPath || activeProject.files.some((f) => f.path === cleanPath)) return;
    const ext = cleanPath.split('.').pop()?.toLowerCase() || 'txt';
    const langMap: Record<string, string> = {
      html: 'html',
      css: 'css',
      js: 'javascript',
      ts: 'typescript',
      tsx: 'tsx',
      json: 'json',
      py: 'python',
      md: 'markdown',
    };
    const nextFiles: ProjectFile[] = [
      ...activeProject.files,
      {
        path: cleanPath,
        language: langMap[ext] || 'plaintext',
        content: '',
        updatedAt: new Date().toISOString(),
      },
    ];
    await persistFiles(activeProject, nextFiles);
    setActiveFilePath(cleanPath);
    setNewFileName('');
    setNewFileOpen(false);
  };

  const handleDeleteFile = async (pathToRemove: string) => {
    if (!activeProject || activeProject.files.length <= 1) return;
    const nextFiles = activeProject.files.filter((f) => f.path !== pathToRemove);
    await persistFiles(activeProject, nextFiles);
    if (activeFilePath === pathToRemove) {
      setActiveFilePath(nextFiles[0]?.path || '');
    }
  };

  const handleDownloadFile = () => {
    if (!activeFile) return;
    const blob = new Blob([activeFile.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = activeFile.path.split('/').pop() || 'code.txt';
    a.click();
    URL.revokeObjectURL(url);
    appendLog(`Downloaded "${activeFile.path}".`);
  };

  const handleRunAiAssist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !aiPrompt.trim() || aiLoading) return;
    setAiLoading(true);
    setAiResponse(null);
    const submittedPrompt = aiPrompt.trim();
    appendLog(`Running Gemini (${selectedModel}) [${aiAction}] on "${activeProject.name}"…`);
    try {
      const res = await apiRequest<{
        conversationId?: string;
        explanation: string;
        suggestedFiles: Array<{ path: string; language: string; content: string }>;
        usage: { inputTokens: number; outputTokens: number; latencyMs: number };
      }>('/api/coding/assist', {
        method: 'POST',
        body: {
          projectId: activeProject.id,
          action: aiAction,
          prompt: submittedPrompt,
          activeFilePath: activeFilePath || activeProject.files[0]?.path,
          model: selectedModel,
          conversationId: conversationId || undefined,
        },
      });
      if (res.conversationId) {
        setConversationId(res.conversationId);
      }
      const nowIso = new Date().toISOString();
      setAiHistoryMessages((prev) => [
        ...prev,
        {
          id: `code-u-${Date.now()}`,
          conversationId: res.conversationId || conversationId || 'pending',
          role: 'user',
          content: `[${aiAction.toUpperCase()}] (${activeFilePath || activeProject.files[0]?.path || 'index.html'}): ${submittedPrompt}`,
          messageType: 'code',
          createdAt: nowIso,
          model: selectedModel,
          metadata: {},
          status: 'completed',
          seq: prev.length + 1,
        },
        {
          id: `code-a-${Date.now() + 1}`,
          conversationId: res.conversationId || conversationId || 'pending',
          role: 'assistant',
          content: res.explanation,
          messageType: 'code',
          createdAt: nowIso,
          model: selectedModel,
          metadata: {},
          status: 'completed',
          seq: prev.length + 2,
        },
      ]);
      setAiResponse({
        explanation: res.explanation,
        suggestedFiles: res.suggestedFiles || [],
      });
      setAiPrompt('');
      appendLog(
        `AI ${aiAction} completed in ${(res.usage.latencyMs / 1000).toFixed(1)}s (${
          res.suggestedFiles.length
        } file update(s) ready).`
      );
      onDataMutated();
      window.dispatchEvent(new CustomEvent('osbd-history-updated'));
    } catch (err) {
      appendLog(`AI Assist error: ${(err as Error).message}`);
    } finally {
      setAiLoading(false);
    }
  };

  const handleApplySuggestedFiles = async () => {
    if (!activeProject || !aiResponse?.suggestedFiles.length) return;
    const map = new Map<string, ProjectFile>();
    for (const f of activeProject.files) map.set(f.path, f);
    const now = new Date().toISOString();
    for (const sug of aiResponse.suggestedFiles) {
      map.set(sug.path, {
        path: sug.path,
        language: sug.language || 'plaintext',
        content: sug.content,
        updatedAt: now,
      });
    }
    const merged = Array.from(map.values());
    await persistFiles(activeProject, merged);
    setActiveFilePath(aiResponse.suggestedFiles[0].path);
    appendLog(`Applied ${aiResponse.suggestedFiles.length} AI-generated file(s).`);
  };

  // Build self-contained HTML preview document for safe sandboxed iframe
  const previewSrcDoc = useMemo(() => {
    if (!activeProject) return '';
    const htmlFile = activeProject.files.find((f) => f.path.endsWith('.html'));
    const cssFiles = activeProject.files.filter((f) => f.path.endsWith('.css'));
    const jsFiles = activeProject.files.filter((f) => f.path.endsWith('.js'));

    if (!htmlFile) {
      return `<html><body style="background:#0b1120;color:#94a3b8;font-family:sans-serif;padding:24px;">No index.html found in this project for browser preview.</body></html>`;
    }
    let doc = htmlFile.content;
    const inlineCss = cssFiles.map((c) => `<style>${c.content}</style>`).join('\n');
    const inlineJs = jsFiles.map((j) => `<script>${j.content}<\/script>`).join('\n');
    doc = doc.replace(/<link[^>]+href=["'][^"']+\.css["'][^>]*>/gi, '');
    doc = doc.replace(/<script[^>]+src=["'][^"']+\.js["'][^>]*><\/script>/gi, '');
    if (doc.includes('</head>')) doc = doc.replace('</head>', `${inlineCss}</head>`);
    else doc = `${inlineCss}${doc}`;
    if (doc.includes('</body>')) doc = doc.replace('</body>', `${inlineJs}</body>`);
    else doc = `${doc}${inlineJs}`;
    return doc;
  }, [activeProject]);

  return (
    <div className="flex flex-col gap-3 h-auto lg:h-[calc(100dvh-116px)] lg:min-h-[600px]">
      {/* Top IDE Workspace Grid: Left Explorer + Center Editor/Preview + Right AI Assistant */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 lg:flex-1 lg:min-h-0">
        {/* Left Project & File Explorer (3 cols) */}
        <aside className="lg:col-span-3 osbd-panel rounded-2xl flex flex-col overflow-hidden max-h-[280px] lg:max-h-none">
          <div className="p-3 border-b border-slate-800/80 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-display text-xs font-bold text-slate-200">Project Explorer</span>
              <button
                type="button"
                onClick={() => setNewProjectOpen((v) => !v)}
                className="p-2 rounded-lg bg-slate-800/80 hover:bg-blue-600 text-slate-300 hover:text-white transition-colors"
                title="Create new project"
              >
                <FolderPlus className="w-3.5 h-3.5" />
              </button>
            </div>

            {newProjectOpen && (
              <form onSubmit={handleCreateProject} className="flex gap-1.5">
                <input
                  type="text"
                  value={newProjectName}
                  onChange={(e) => setNewProjectName(e.target.value)}
                  placeholder="Project name…"
                  className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-[#080D1B] border border-slate-700 text-xs text-white focus:outline-none focus:border-blue-500"
                />
                <button
                  type="submit"
                  className="px-2.5 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold"
                >
                  Add
                </button>
              </form>
            )}

            <select
              value={activeProjectId}
              onChange={(e) => {
                const next = projects.find((p) => p.id === e.target.value);
                setActiveProjectId(e.target.value);
                setActiveFilePath(next?.files[0]?.path || '');
                setDirty(false);
              }}
              aria-label="Select project"
              className="w-full bg-[#090F1E] border border-slate-700/80 rounded-lg px-2.5 py-2 text-xs text-slate-100 focus:outline-none focus:border-blue-500"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          {/* File List */}
          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            <div className="flex items-center justify-between px-2 py-1 text-[11px] text-slate-500">
              <span>Files ({activeProject?.files.length || 0})</span>
              <button
                type="button"
                onClick={() => setNewFileOpen((v) => !v)}
                className="text-blue-400 hover:text-blue-300 inline-flex items-center gap-1 min-h-[28px]"
              >
                <Plus className="w-3 h-3" />
                New File
              </button>
            </div>

            {newFileOpen && (
              <form onSubmit={handleAddFile} className="flex gap-1.5 px-1 pb-2">
                <input
                  type="text"
                  value={newFileName}
                  onChange={(e) => setNewFileName(e.target.value)}
                  placeholder="component.ts"
                  className="flex-1 min-w-0 px-2 py-1.5 rounded-lg bg-[#080D1B] border border-slate-700 text-xs text-white font-mono focus:outline-none focus:border-blue-500"
                />
                <button
                  type="submit"
                  className="px-2.5 py-1.5 rounded-lg bg-blue-600 text-white text-[11px] font-semibold"
                >
                  Create
                </button>
              </form>
            )}

            {(activeProject?.files || []).map((file) => (
              <div
                key={file.path}
                className={`group flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs transition-colors ${
                  activeFilePath === file.path
                    ? 'bg-indigo-600/25 border border-indigo-400/35 text-white'
                    : 'hover:bg-slate-800/60 border border-transparent text-slate-300'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setActiveFilePath(file.path)}
                  className="flex items-center gap-2 min-w-0 flex-1 text-left font-mono min-h-[32px]"
                >
                  <FileCode2 className="w-3.5 h-3.5 text-indigo-300 shrink-0" />
                  <span className="truncate">{file.path}</span>
                </button>
                {(activeProject?.files.length || 0) > 1 && (
                  <button
                    type="button"
                    onClick={() => handleDeleteFile(file.path)}
                    aria-label={`Delete ${file.path}`}
                    className="opacity-100 lg:opacity-0 lg:group-hover:opacity-100 text-slate-500 hover:text-rose-400 p-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </aside>

        {/* Center Code Editor & Live Preview (5 cols) */}
        <section className="lg:col-span-5 osbd-panel rounded-2xl flex flex-col overflow-hidden min-h-[340px] lg:min-h-0">
          <div className="px-3 sm:px-3.5 py-2.5 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2 bg-[#0A1020]">
            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-900 border border-slate-800">
              <button
                type="button"
                onClick={() => setCenterMode('editor')}
                className={`px-2.5 min-h-[34px] py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5 ${
                  centerMode === 'editor' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <Code2 className="w-3.5 h-3.5" />
                <span>Code</span>
              </button>
              <button
                type="button"
                onClick={() => setCenterMode('preview')}
                className={`px-2.5 min-h-[34px] py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5 ${
                  centerMode === 'preview' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Preview</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => activeProject && persistFiles(activeProject, activeProject.files)}
                disabled={saving || !dirty}
                className="px-2.5 min-h-[34px] py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-45 text-xs text-slate-100 inline-flex items-center gap-1.5"
              >
                <Save className="w-3.5 h-3.5 text-emerald-400" />
                <span>{saving ? 'Saving…' : dirty ? 'Save' : 'Saved'}</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadFile}
                disabled={!activeFile}
                title="Download active file"
                className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white"
              >
                <Download className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {centerMode === 'editor' ? (
            <div className="flex-1 flex flex-col min-h-[300px] lg:min-h-0 bg-[#070C18]">
              <div className="px-3.5 py-1.5 border-b border-slate-800/60 flex items-center justify-between text-[11px] font-mono text-slate-400">
                <span className="truncate">{activeFile?.path || 'No file selected'}</span>
                <span className="shrink-0 ml-2">{activeFile ? `${activeFile.content.split('\n').length} lines` : ''}</span>
              </div>
              <textarea
                value={activeFile?.content || ''}
                onChange={(e) => updateActiveFileContent(e.target.value)}
                spellCheck={false}
                className="flex-1 w-full min-h-[260px] lg:min-h-0 p-3.5 sm:p-4 bg-transparent text-[13px] leading-relaxed font-mono text-slate-100 focus:outline-none resize-none"
              />
            </div>
          ) : (
            <div className="flex-1 bg-white min-h-[300px] lg:min-h-0 relative">
              <iframe
                title="Sandboxed HTML Preview"
                sandbox="allow-scripts"
                srcDoc={previewSrcDoc}
                className="w-full h-full min-h-[300px] border-0"
              />
            </div>
          )}
        </section>

        {/* Right AI Coding Assistant (4 cols) */}
        <aside className="lg:col-span-4 osbd-panel rounded-2xl flex flex-col overflow-hidden min-h-[320px] lg:min-h-0">
          <div className="p-3.5 border-b border-slate-800/80 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Sparkles className="w-4 h-4 text-indigo-400 shrink-0" />
              <span className="font-display text-xs font-bold text-white truncate">AI Coding Assistant</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {conversationId && (
                <button
                  type="button"
                  onClick={() => {
                    setConversationId(null);
                    setAiHistoryMessages([]);
                    setAiResponse(null);
                    setProjectUnavailableNotice(null);
                  }}
                  className="text-[11px] text-indigo-400 hover:text-indigo-300"
                >
                  New Thread
                </button>
              )}
              <span className="text-[11px] font-mono text-slate-400 truncate max-w-[120px]">{selectedModel}</span>
            </div>
          </div>

          {/* Action Selector */}
          <div className="px-3.5 pt-3 grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {(['generate', 'debug', 'refactor', 'explain'] as const).map((act) => (
              <button
                key={act}
                type="button"
                onClick={() => setAiAction(act)}
                className={`min-h-[36px] py-1.5 px-2 rounded-lg text-[11.5px] font-medium capitalize transition-colors ${
                  aiAction === act
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-900/90 text-slate-400 hover:text-slate-200 border border-slate-800'
                }`}
              >
                {act}
              </button>
            ))}
          </div>

          {/* AI Output Area */}
          <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
            {projectUnavailableNotice && (
              <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11.5px] text-amber-200 flex items-start gap-2">
                <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                <span>{projectUnavailableNotice}</span>
              </div>
            )}

            {aiHistoryMessages.length > 0 && (
              <div className="space-y-2 pb-2 border-b border-slate-800/70">
                <div className="text-[11px] font-medium text-slate-400">
                  Saved Coding Thread ({aiHistoryMessages.length})
                </div>
                {aiHistoryMessages.slice(-6).map((m) => (
                  <div
                    key={m.id}
                    className={`p-2.5 rounded-xl text-xs ${
                      m.role === 'user'
                        ? 'bg-indigo-600/15 border border-indigo-500/30 text-indigo-100'
                        : 'bg-[#0B1224] border border-slate-800 text-slate-200'
                    }`}
                  >
                    {m.role === 'user' ? (
                      <div className="font-mono text-[11px] whitespace-pre-wrap">{m.content}</div>
                    ) : (
                      <MarkdownRenderer content={m.content} />
                    )}
                  </div>
                ))}
              </div>
            )}

            {aiLoading ? (
              <div className="p-5 rounded-xl bg-slate-900/80 border border-slate-800 flex items-center gap-3 text-xs text-slate-300">
                <Loader2 className="w-4 h-4 text-indigo-400 animate-spin shrink-0" />
                <span>Analyzing project files and generating code with Gemini…</span>
              </div>
            ) : aiResponse ? (
              <div className="space-y-3">
                <div className="p-3.5 rounded-xl bg-[#0B1224] border border-slate-800">
                  <MarkdownRenderer content={aiResponse.explanation} />
                </div>
                {aiResponse.suggestedFiles.length > 0 && (
                  <div className="p-3.5 rounded-xl bg-indigo-500/10 border border-indigo-400/30 space-y-2.5">
                    <div className="text-xs font-semibold text-indigo-200">
                      Prepared {aiResponse.suggestedFiles.length} File Update(s):
                    </div>
                    <div className="space-y-1">
                      {aiResponse.suggestedFiles.map((f) => (
                        <div key={f.path} className="text-[11.5px] font-mono text-slate-300 truncate">
                          · {f.path} ({f.content.split('\n').length} lines)
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={handleApplySuggestedFiles}
                      className="w-full py-2 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Apply Changes to Project</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="p-4 rounded-xl bg-slate-900/50 border border-slate-800/70 text-xs text-slate-400 leading-relaxed">
                Ask Gemini to build a new section, debug logic in{' '}
                <span className="font-mono text-slate-200">{activeFile?.path || 'your project'}</span>,
                refactor styles, or explain the codebase architecture.
              </div>
            )}
          </div>

          {/* Prompt Form */}
          <form onSubmit={handleRunAiAssist} className="p-3 border-t border-slate-800/80 space-y-2">
            <textarea
              rows={2}
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
              placeholder={`Describe what to ${aiAction} in this project…`}
              className="w-full resize-none rounded-xl bg-[#080D1B] border border-slate-800 focus:border-indigo-500/60 p-2.5 text-xs text-white placeholder:text-slate-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={aiLoading || !aiPrompt.trim()}
              className="w-full py-2 px-3 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 disabled:opacity-45 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Run {aiAction[0].toUpperCase() + aiAction.slice(1)}</span>
            </button>
          </form>
        </aside>
      </div>

      {/* Bottom Terminal / Output Panel */}
      <div className="h-36 lg:h-32 shrink-0 osbd-panel rounded-2xl flex flex-col overflow-hidden">
        <div className="px-3.5 py-2 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-1.5 text-xs">
          <div className="flex items-center gap-2 text-slate-300 font-medium">
            <Terminal className="w-3.5 h-3.5 text-blue-400 shrink-0" />
            <span>Workspace Output</span>
          </div>
          <span className="text-[11px] text-slate-500 truncate">
            Browser HTML/JS Preview Active
          </span>
        </div>
        <div className="flex-1 overflow-y-auto px-3.5 py-2 font-mono text-[11.5px] text-slate-400 space-y-1">
          {terminalLogs.map((line, i) => (
            <div key={i} className="leading-snug break-words">
              {line}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
