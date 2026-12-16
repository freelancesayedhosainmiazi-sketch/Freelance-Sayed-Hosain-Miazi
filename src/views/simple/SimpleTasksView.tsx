import React, { useState } from 'react';
import { CalendarClock, CheckSquare, GitBranch, ShieldAlert } from 'lucide-react';
import type {
  AgentProfile,
  AgentTaskRecord,
  ApprovalRequestRecord,
  ProjectWorkspace,
  ScheduledTaskRecord,
  WorkflowDefinition,
  WorkflowExecutionRecord,
} from '../../lib/agentTypes';
import { ApprovalsSchedulerTab } from '../agents/ApprovalsSchedulerTab';
import { TaskManagerTab } from '../agents/TaskManagerTab';
import { WorkflowBuilderTab } from '../agents/WorkflowBuilderTab';

type TasksSubView = 'tasks' | 'approvals' | 'workflows';

interface SimpleTasksViewProps {
  projectId: string;
  projects: ProjectWorkspace[];
  onSelectProject: (projectId: string) => void;
  tasks: AgentTaskRecord[];
  agents: AgentProfile[];
  workflows: WorkflowDefinition[];
  workflowExecs: WorkflowExecutionRecord[];
  approvals: ApprovalRequestRecord[];
  schedules: ScheduledTaskRecord[];
  selectedTaskId: string | null;
  onSelectTask: (taskId: string | null) => void;
  onRefresh: () => Promise<void>;
}

export const SimpleTasksView: React.FC<SimpleTasksViewProps> = ({
  projectId,
  projects,
  onSelectProject,
  tasks,
  agents,
  workflows,
  workflowExecs,
  approvals,
  schedules,
  selectedTaskId,
  onSelectTask,
  onRefresh,
}) => {
  const pendingCount = approvals.filter((a) => a.status === 'pending').length;
  const [subView, setSubView] = useState<TasksSubView>('tasks');

  return (
    <div className="max-w-5xl mx-auto w-full py-4 sm:py-6 px-2 sm:px-4 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold text-white">Tasks</h2>
          <p className="text-xs text-slate-400">
            Manage running, completed, and failed tasks, human approvals, workflows, and schedules.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={projectId}
            onChange={(e) => onSelectProject(e.target.value)}
            aria-label="Select project"
            className="bg-[#0D1528] border border-slate-800 rounded-xl px-3 py-1.5 text-xs text-slate-200 max-w-[200px] focus:outline-none focus:border-emerald-500"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#0D1528] border border-slate-800">
            <button
              type="button"
              onClick={() => setSubView('tasks')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                subView === 'tasks'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <CheckSquare className="w-3.5 h-3.5" />
              <span>Tasks ({tasks.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setSubView('approvals')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                subView === 'approvals'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {pendingCount > 0 ? (
                <ShieldAlert className="w-3.5 h-3.5 text-amber-300" />
              ) : (
                <CalendarClock className="w-3.5 h-3.5" />
              )}
              <span>
                {pendingCount > 0 ? `Approvals (${pendingCount})` : 'Approvals & Schedules'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setSubView('workflows')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                subView === 'workflows'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <GitBranch className="w-3.5 h-3.5" />
              <span>Workflows</span>
            </button>
          </div>
        </div>
      </div>

      {subView === 'tasks' && (
        <TaskManagerTab
          projectId={projectId}
          tasks={tasks}
          agents={agents}
          selectedTaskId={selectedTaskId}
          onSelectTask={onSelectTask}
          onTasksChanged={() => void onRefresh()}
        />
      )}

      {subView === 'approvals' && (
        <ApprovalsSchedulerTab
          projectId={projectId}
          agents={agents}
          workflows={workflows}
          approvals={approvals}
          schedules={schedules}
          onRefresh={() => void onRefresh()}
        />
      )}

      {subView === 'workflows' && (
        <WorkflowBuilderTab
          projectId={projectId}
          agents={agents}
          workflows={workflows}
          executions={workflowExecs}
          onWorkflowsChanged={() => void onRefresh()}
        />
      )}
    </div>
  );
};
