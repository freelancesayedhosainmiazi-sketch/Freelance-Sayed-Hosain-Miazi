/**
 * Optional Standalone Background Worker Entrypoint
 * Run independently of the web dashboard / Express HTTP server:
 *   npx tsx server/quotex/workerStandalone.ts
 */
import { quotexDb } from './db.ts';
import { QuotexMonitorWorker } from './worker.ts';

const intervalSec = Math.max(30, Number(process.env.QUOTEX_WORKER_INTERVAL_SEC || 90));
const worker = new QuotexMonitorWorker(quotexDb);

console.log(`[Quotex Standalone Worker] Starting 5-pair monitoring loop (${intervalSec}s interval)...`);
worker.start(intervalSec);

const shutdown = (signal: string) => {
  console.log(`[Quotex Standalone Worker] Received ${signal}, stopping gracefully...`);
  worker.stop();
  process.exit(0);
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
