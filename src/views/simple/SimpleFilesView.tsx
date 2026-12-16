import React from 'react';
import type { ProjectWorkspace } from '../../lib/agentTypes';
import { ResearchBrowserFilesTab } from '../agents/ResearchBrowserFilesTab';

interface SimpleFilesViewProps {
  projectId: string;
  projects: ProjectWorkspace[];
  onSelectProject: (projectId: string) => void;
}

export const SimpleFilesView: React.FC<SimpleFilesViewProps> = ({
  projectId,
  projects,
  onSelectProject,
}) => {
  return (
    <div className="max-w-5xl mx-auto w-full py-5 sm:py-7 px-3 sm:px-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-semibold text-white">Files</h1>
          <p className="text-xs text-slate-400">
            Uploaded documents, generated deliverables, web research, and project memory.
          </p>
        </div>

        <select
          value={projectId}
          onChange={(e) => onSelectProject(e.target.value)}
          aria-label="Select project"
          className="bg-[#0D1528] border border-slate-800 rounded-xl px-3 py-1.5 text-xs text-slate-200 max-w-[220px] focus:outline-none focus:border-emerald-500"
        >
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>

      <ResearchBrowserFilesTab projectId={projectId} initialSubTab="files" />
    </div>
  );
};
