import 'dotenv/config';
import { providerRegistry } from '../providers/geminiProvider.ts';
import { quotexDb } from '../quotex/db.ts';
import { workspaceStore } from '../store.ts';
import { AgentExecutor } from './agentExecutor.ts';
import { agentDb } from './db.ts';
import { AgentMemoryService } from './memoryService.ts';
import { AgentSchedulerWorker } from './scheduler.ts';
import { AgentTaskEngine } from './taskEngine.ts';
import { AgentToolGateway } from './toolGateway.ts';
import { WorkflowExecutionEngine } from './workflowEngine.ts';

const memoryService = new AgentMemoryService(agentDb);
const toolGateway = new AgentToolGateway({
  db: agentDb,
  memory: memoryService,
  providerRegistry,
  quotexDb,
  getUsageMode: () => workspaceStore.state.aiUsageMode,
});
const executor = new AgentExecutor({
  db: agentDb,
  memory: memoryService,
  tools: toolGateway,
  providerRegistry,
  getUsageMode: () => workspaceStore.state.aiUsageMode,
});
const taskEngine = new AgentTaskEngine({ db: agentDb, executor });
const workflowEngine = new WorkflowExecutionEngine({ db: agentDb, executor, tools: toolGateway });

const worker = new AgentSchedulerWorker({
  db: agentDb,
  taskEngine,
  workflowEngine,
  resolveUser: (userId) =>
    workspaceStore.state.users.find((u) => u.id === userId) ||
    workspaceStore.state.users[0],
});

const intervalSec = Number(process.env.AGENT_WORKER_INTERVAL_SEC || 30);
worker.start(intervalSec);
console.log(`OSBD Agent Workforce standalone worker active (interval=${intervalSec}s).`);

const stop = () => {
  worker.stop();
  process.exit(0);
};
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
