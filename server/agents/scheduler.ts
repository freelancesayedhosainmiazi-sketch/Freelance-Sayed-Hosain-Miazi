import type { ScheduledTaskRecord, ScheduleType } from '../../src/lib/agentTypes.ts';
import type { WorkspaceUser } from '../types.ts';
import type { AgentWorkforceDatabase } from './db.ts';
import type { AgentTaskEngine } from './taskEngine.ts';
import type { WorkflowExecutionEngine } from './workflowEngine.ts';

export function computeNextRunAt(
  scheduleType: ScheduleType,
  cronOrInterval: string,
  fromDate: Date = new Date()
): string | null {
  const base = new Date(fromDate.getTime());
  if (scheduleType === 'one-time') {
    return null; // Disable after execution
  }
  if (scheduleType === 'daily') {
    base.setUTCDate(base.getUTCDate() + 1);
    return base.toISOString();
  }
  if (scheduleType === 'weekly') {
    base.setUTCDate(base.getUTCDate() + 7);
    return base.toISOString();
  }
  if (scheduleType === 'monthly') {
    base.setUTCMonth(base.getUTCMonth() + 1);
    return base.toISOString();
  }
  // custom: parse minutes (e.g. "30" or "60m" or "2h")
  const raw = cronOrInterval.trim().toLowerCase();
  let minutes = 60;
  if (raw.endsWith('h')) {
    const h = Number(raw.slice(0, -1));
    if (Number.isFinite(h) && h >= 1) minutes = h * 60;
  } else {
    const m = Number(raw.replace(/m$/, ''));
    if (Number.isFinite(m) && m >= 5) minutes = m;
  }
  return new Date(base.getTime() + minutes * 60_000).toISOString();
}

export class AgentSchedulerWorker {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private tickInProgress = false;
  tickCount = 0;
  lastTickAt: string | null = null;

  constructor(
    private readonly deps: {
      db: AgentWorkforceDatabase;
      taskEngine: AgentTaskEngine;
      workflowEngine: WorkflowExecutionEngine;
      resolveUser: (userId: string) => WorkspaceUser;
    }
  ) {}

  isRunning(): boolean {
    return this.running;
  }

  start(intervalSec = 45) {
    if (this.running) return;
    this.running = true;
    // Defer initial tick slightly so server boot completes immediately
    setTimeout(() => {
      if (this.running) {
        void this.tick();
      }
    }, 3000);
    this.timer = setInterval(() => {
      void this.tick();
    }, Math.max(15, intervalSec) * 1000);
  }

  stop() {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(now: Date = new Date()): Promise<{ processed: number }> {
    if (this.tickInProgress) return { processed: 0 };
    this.tickInProgress = true;
    this.tickCount++;
    const nowIso = now.toISOString();
    this.lastTickAt = nowIso;

    let processed = 0;
    try {
      const due = this.deps.db.listDueScheduledTasks(nowIso);
      for (const sched of due) {
        await this.executeSchedule(sched, now);
        processed++;
      }
    } catch (err) {
      this.deps.db.recordError({
        source: 'AgentSchedulerWorker.tick',
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      this.tickInProgress = false;
    }
    return { processed };
  }

  async executeSchedule(sched: ScheduledTaskRecord, now: Date = new Date()): Promise<void> {
    const user = this.deps.resolveUser(sched.createdBy);
    const nowIso = now.toISOString();
    try {
      let lastTaskId = sched.lastTaskId;
      if (sched.workflowId) {
        const exec = await this.deps.workflowEngine.executeWorkflow({
          workflowId: sched.workflowId,
          projectId: sched.projectId,
          user,
          initialInput: { prompt: sched.prompt },
        });
        lastTaskId = exec.taskId;
      } else {
        const res = await this.deps.taskEngine.createAndPlanTask({
          projectId: sched.projectId,
          user,
          prompt: sched.prompt,
          executionMode: sched.executionMode,
          preferredAgentId: sched.agentId,
          autoExecute: true,
        });
        lastTaskId = res.task.id;
      }

      const nextRunAt = computeNextRunAt(sched.scheduleType, sched.cronOrInterval, now);
      this.deps.db.updateScheduledTask(sched.id, {
        lastRunAt: nowIso,
        lastTaskId: lastTaskId || undefined,
        runCount: sched.runCount + 1,
        ...(nextRunAt ? { nextRunAt } : { status: 'disabled' }),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const nextRunAt = computeNextRunAt(sched.scheduleType, sched.cronOrInterval, now);
      this.deps.db.updateScheduledTask(sched.id, {
        lastRunAt: nowIso,
        runCount: sched.runCount + 1,
        failureCount: sched.failureCount + 1,
        ...(nextRunAt ? { nextRunAt } : { status: 'disabled' }),
      });
      this.deps.db.recordError({
        source: 'AgentSchedulerWorker.executeSchedule',
        agentId: sched.agentId,
        userId: sched.createdBy,
        message: `Scheduled task "${sched.name}" failed: ${msg}`,
      });
      this.deps.db.createNotification({
        userId: sched.createdBy,
        projectId: sched.projectId,
        taskId: null,
        severity: 'error',
        title: `Schedule Failed: ${sched.name}`,
        body: msg,
      });
    }
  }
}
