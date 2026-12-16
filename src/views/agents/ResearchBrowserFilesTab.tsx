import React, { useEffect, useState } from 'react';
import {
  Brain,
  Download,
  ExternalLink,
  FileText,
  Globe,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import type {
  KnowledgeDocument,
  MemoryCategory,
  ProjectMemoryEntry,
} from '../../lib/agentTypes';
import { MarkdownRenderer } from '../../components/MarkdownRenderer';

const MEMORY_CATEGORIES: Array<{ value: MemoryCategory; label: string }> = [
  { value: 'project_memory', label: 'Project Memory' },
  { value: 'business_knowledge', label: 'Business Knowledge' },
  { value: 'agent_instructions', label: 'Agent Instructions' },
  { value: 'user_preferences', label: 'User Preferences' },
  { value: 'previous_task_context', label: 'Previous Task Context' },
  { value: 'uploaded_knowledge', label: 'Uploaded Knowledge' },
  { value: 'workflow_memory', label: 'Workflow Memory' },
];

interface ResearchBrowserFilesTabProps {
  projectId: string;
  initialSubTab?: 'browser' | 'files' | 'memory';
}

export const ResearchBrowserFilesTab: React.FC<ResearchBrowserFilesTabProps> = ({
  projectId,
  initialSubTab = 'browser',
}) => {
  const [subTab, setSubTab] = useState<'browser' | 'files' | 'memory'>(initialSubTab);

  // Browser Research state
  const [searchMode, setSearchMode] = useState<'search' | 'read_url'>('search');
  const [queryOrUrl, setQueryOrUrl] = useState('');
  const [researchBusy, setResearchBusy] = useState(false);
  const [researchResult, setResearchResult] = useState<Record<string, unknown> | null>(null);
  const [researchError, setResearchError] = useState<string | null>(null);

  // Files state
  const [documents, setDocuments] = useState<KnowledgeDocument[]>([]);
  const [fileSearch, setFileSearch] = useState('');
  const [previewDoc, setPreviewDoc] = useState<KnowledgeDocument | null>(null);
  const [exportName, setExportName] = useState('osbd-report');
  const [exportFormat, setExportFormat] = useState<'md' | 'txt' | 'csv' | 'json' | 'pdf'>('md');
  const [exportContent, setExportContent] = useState('');
  const [fileBusy, setFileBusy] = useState(false);

  // Memory state
  const [memories, setMemories] = useState<ProjectMemoryEntry[]>([]);
  const [memCategory, setMemCategory] = useState<MemoryCategory>('project_memory');
  const [memTitle, setMemTitle] = useState('');
  const [memContent, setMemContent] = useState('');

  const loadFilesAndMemory = async () => {
    try {
      const [filesRes, memRes] = await Promise.all([
        apiRequest<{ documents: KnowledgeDocument[] }>(`/api/agents/files?projectId=${projectId}`),
        apiRequest<{ memories: ProjectMemoryEntry[] }>(`/api/agents/memory?projectId=${projectId}`),
      ]);
      setDocuments(filesRes.documents);
      setMemories(memRes.memories);
    } catch {
      // handled cleanly
    }
  };

  useEffect(() => {
    void loadFilesAndMemory();
  }, [projectId]);

  const handleBrowserResearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!queryOrUrl.trim()) return;
    setResearchBusy(true);
    setResearchError(null);
    setResearchResult(null);
    try {
      const res = await apiRequest<{ output: Record<string, unknown>; durationMs: number }>(
        '/api/agents/browser-research',
        {
          method: 'POST',
          body: { projectId, mode: searchMode, queryOrUrl: queryOrUrl.trim() },
        }
      );
      setResearchResult({ ...res.output, durationMs: res.durationMs });
    } catch (err) {
      setResearchError(err instanceof Error ? err.message : 'Browser research failed.');
    } finally {
      setResearchBusy(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileBusy(true);
    try {
      const isText =
        file.type.startsWith('text/') ||
        /\.(txt|md|csv|json|ts|tsx|js|html|css|log|yaml|yml)$/i.test(file.name);
      const content = isText
        ? await file.text()
        : await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => {
              const str = String(reader.result || '');
              resolve(str.includes(',') ? str.split(',')[1] : str);
            };
            reader.onerror = () => reject(new Error('Failed to read file.'));
            reader.readAsDataURL(file);
          });

      await apiRequest('/api/agents/files/upload', {
        method: 'POST',
        body: {
          projectId,
          filename: file.name,
          mimeType: file.type || 'text/plain',
          content,
          isBase64: !isText,
        },
      });
      await loadFilesAndMemory();
    } finally {
      setFileBusy(false);
      e.target.value = '';
    }
  };

  const handleExport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!exportContent.trim()) return;
    setFileBusy(true);
    try {
      await apiRequest('/api/agents/files/export', {
        method: 'POST',
        body: { projectId, filename: exportName, format: exportFormat, content: exportContent },
      });
      setExportContent('');
      await loadFilesAndMemory();
    } finally {
      setFileBusy(false);
    }
  };

  const handleDownloadFile = async (doc: KnowledgeDocument) => {
    const token = window.sessionStorage.getItem('osbd_auth_token') || window.localStorage.getItem('osbd_auth_token');
    const resp = await fetch(`/api/agents/files/${doc.id}/download?projectId=${projectId}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!resp.ok) return;
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = doc.filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDeleteDoc = async (docId: string) => {
    await apiRequest(`/api/agents/files/${docId}?projectId=${projectId}`, { method: 'DELETE' });
    if (previewDoc?.id === docId) setPreviewDoc(null);
    await loadFilesAndMemory();
  };

  const handleSaveMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memTitle.trim() || !memContent.trim()) return;
    await apiRequest('/api/agents/memory', {
      method: 'POST',
      body: { projectId, category: memCategory, title: memTitle, content: memContent },
    });
    setMemTitle('');
    setMemContent('');
    await loadFilesAndMemory();
  };

  const filteredDocs = documents.filter((d) =>
    !fileSearch.trim() ? true : d.filename.toLowerCase().includes(fileSearch.toLowerCase())
  );

  return (
    <div className="space-y-4">
      {/* Sub-Tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'browser' as const, label: 'Browser Research', icon: Globe },
          { id: 'files' as const, label: `Project Files (${documents.length})`, icon: FileText },
          { id: 'memory' as const, label: `Project Memory (${memories.length})`, icon: Brain },
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium border transition-colors ${
                active
                  ? 'bg-blue-600/20 border-blue-500/40 text-blue-200'
                  : 'bg-[#0D1528] border-slate-800 text-slate-300 hover:border-slate-700'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Browser Research */}
      {subTab === 'browser' && (
        <div className="p-5 rounded-xl bg-[#0D1528] border border-slate-800/80 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-white">
                Grounded Web Search & SSRF-Safe Public Page Reader
              </h3>
              <p className="text-xs text-slate-400">
                Runs real Google Search grounding or reads public HTTP/HTTPS pages with private-IP SSRF blocking. Interactive Playwright browser automation is not configured in this environment.
              </p>
            </div>
          </div>

          <form onSubmit={handleBrowserResearch} className="flex flex-col sm:flex-row gap-2.5">
            <select
              value={searchMode}
              onChange={(e) => setSearchMode(e.target.value as 'search' | 'read_url')}
              aria-label="Research tool mode"
              className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
            >
              <option value="search">Google Search Grounding</option>
              <option value="read_url">Read Public URL (SSRF-Guarded)</option>
            </select>
            <input
              type="text"
              value={queryOrUrl}
              onChange={(e) => setQueryOrUrl(e.target.value)}
              placeholder={
                searchMode === 'search'
                  ? 'Enter research query (e.g., PostgreSQL zero-downtime migration patterns)...'
                  : 'Enter public https:// URL...'
              }
              className="flex-1 px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white"
            />
            <button
              type="submit"
              disabled={researchBusy}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white disabled:opacity-50 whitespace-nowrap"
            >
              {researchBusy ? 'Researching…' : 'Execute Research'}
            </button>
          </form>

          {researchError && (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200">
              {researchError}
            </div>
          )}

          {researchResult && (
            <div className="p-4 rounded-xl bg-slate-900/75 border border-slate-800 space-y-3">
              {typeof researchResult.markdown === 'string' && (
                <div className="text-xs text-slate-100 leading-relaxed">
                  <MarkdownRenderer content={researchResult.markdown} />
                </div>
              )}
              {typeof researchResult.extractedText === 'string' && (
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-amber-300">
                    {String(researchResult.title || researchResult.url)} · Untrusted External Content
                  </div>
                  <pre className="p-3 rounded-lg bg-[#070B14] border border-slate-800 text-[11px] text-slate-300 whitespace-pre-wrap max-h-72 overflow-y-auto">
                    {researchResult.extractedText}
                  </pre>
                </div>
              )}
              {Array.isArray(researchResult.sources) && researchResult.sources.length > 0 && (
                <div className="pt-2 border-t border-slate-800 space-y-1">
                  <div className="text-[11px] font-semibold text-slate-300">Verified Citations</div>
                  <div className="flex flex-col gap-1">
                    {(researchResult.sources as Array<{ title: string; url: string }>).map((s, idx) => (
                      <a
                        key={idx}
                        href={s.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs text-blue-400 hover:text-blue-300 truncate"
                      >
                        <ExternalLink className="w-3 h-3 shrink-0" />
                        <span className="truncate">{s.title || s.url}</span>
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Project Files */}
      {subTab === 'files' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 p-4 rounded-xl bg-[#0D1528] border border-slate-800/80 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={fileSearch}
                  onChange={(e) => setFileSearch(e.target.value)}
                  placeholder="Search project files..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white"
                />
              </div>
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>{fileBusy ? 'Uploading…' : 'Upload File'}</span>
                <input type="file" onChange={handleFileUpload} className="hidden" />
              </label>
            </div>

            <div className="divide-y divide-slate-800/70 max-h-96 overflow-y-auto">
              {filteredDocs.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  No files stored in this project yet. Upload CSV, JSON, MD, TXT, or PDF files.
                </div>
              ) : (
                filteredDocs.map((doc) => (
                  <div
                    key={doc.id}
                    className="py-2.5 flex items-center justify-between gap-3 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => setPreviewDoc(doc)}
                      className="text-left min-w-0 flex-1 hover:text-blue-300"
                    >
                      <div className="font-medium text-white truncate">{doc.filename}</div>
                      <div className="text-[11px] font-mono text-slate-400 tabular-nums">
                        {doc.sizeBytes} bytes · {doc.status}
                      </div>
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleDownloadFile(doc)}
                        className="p-1.5 rounded bg-slate-900 border border-slate-700 text-slate-300 hover:text-white"
                        aria-label={`Download ${doc.filename}`}
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteDoc(doc.id)}
                        className="p-1.5 rounded bg-rose-500/10 border border-rose-500/30 text-rose-300"
                        aria-label={`Delete ${doc.filename}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="lg:col-span-5 space-y-4">
            {previewDoc && (
              <div className="p-4 rounded-xl bg-[#0D1528] border border-slate-800/80 space-y-2">
                <div className="text-xs font-semibold text-white truncate">Preview: {previewDoc.filename}</div>
                <pre className="p-3 rounded-lg bg-[#070B14] border border-slate-800 text-[11px] text-slate-300 whitespace-pre-wrap max-h-48 overflow-y-auto">
                  {previewDoc.extractedText.slice(0, 4000)}
                </pre>
              </div>
            )}

            <form onSubmit={handleExport} className="p-4 rounded-xl bg-[#0D1528] border border-slate-800/80 space-y-3">
              <h4 className="text-xs font-semibold text-white">Create / Export Deliverable File</h4>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={exportName}
                  onChange={(e) => setExportName(e.target.value)}
                  placeholder="Filename"
                  className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white"
                />
                <select
                  value={exportFormat}
                  onChange={(e) => setExportFormat(e.target.value as 'md' | 'txt' | 'csv' | 'json' | 'pdf')}
                  className="bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white"
                >
                  <option value="md">.md</option>
                  <option value="pdf">.pdf</option>
                  <option value="csv">.csv</option>
                  <option value="json">.json</option>
                  <option value="txt">.txt</option>
                </select>
              </div>
              <textarea
                rows={4}
                value={exportContent}
                onChange={(e) => setExportContent(e.target.value)}
                placeholder="Paste deliverable content to compile & store..."
                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white"
              />
              <button
                type="submit"
                disabled={fileBusy}
                className="w-full py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
              >
                Compile & Save to Project
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Project Memory (Isolated per Project) */}
      {subTab === 'memory' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 p-4 rounded-xl bg-[#0D1528] border border-slate-800/80 space-y-3">
            <h3 className="text-sm font-semibold text-white">
              Project-Isolated Agent Memory ({memories.length})
            </h3>
            <div className="space-y-2 max-h-[460px] overflow-y-auto">
              {memories.map((m) => (
                <div key={m.id} className="p-3 rounded-lg bg-slate-900/75 border border-slate-800 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white">{m.title}</span>
                    <div className="flex items-center gap-2">
                      <span className="text-[10.5px] font-mono text-blue-300">{m.category}</span>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiRequest(`/api/agents/memory/${m.id}?projectId=${projectId}`, {
                            method: 'DELETE',
                          });
                          void loadFilesAndMemory();
                        }}
                        className="text-rose-400 hover:text-rose-300"
                        aria-label="Delete memory"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <p className="text-xs text-slate-300 whitespace-pre-wrap">{m.content}</p>
                </div>
              ))}
            </div>
          </div>

          <form
            onSubmit={handleSaveMemory}
            className="lg:col-span-5 p-4 rounded-xl bg-[#0D1528] border border-slate-800/80 space-y-3 h-fit"
          >
            <h4 className="text-xs font-semibold text-white">Add Project Memory Entry</h4>
            <select
              value={memCategory}
              onChange={(e) => setMemCategory(e.target.value as MemoryCategory)}
              className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white"
            >
              {MEMORY_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={memTitle}
              onChange={(e) => setMemTitle(e.target.value)}
              placeholder="Memory title..."
              className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white"
            />
            <textarea
              rows={4}
              value={memContent}
              onChange={(e) => setMemContent(e.target.value)}
              placeholder="Instructions, business rules, or factual reference strictly isolated to this project..."
              className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 w-full py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Save Memory Entry</span>
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
