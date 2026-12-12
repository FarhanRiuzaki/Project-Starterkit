// The worker process: same image as the API, `bun src/worker.ts`. Runs the job handlers and the cron on pg-boss
// (kernel/jobs.ts); its only port is the probe (GET /healthz on API_HOST:WORKER_HEALTH_PORT).
import { loadWorkerConfig } from "./kernel/config";
import { closeJobs, type JobHandler, type QueueName, startWorker, workerAlive } from "./kernel/jobs";
import { log } from "./kernel/log";
import { registerModuleDefinitions } from "./modules";
import { approvalRecipientHandlers, enqueueApprovalRecipients } from "./modules/approvals";
import { prepareReportWorker } from "./modules/reports";
import { mappingHandlers } from "./modules/mappings";
import { notificationHandlers } from "./modules/notifications";
import { workerDb, workerClient } from "./kernel/worker-db";

const { API_HOST, WORKER_HEALTH_PORT } = loadWorkerConfig(process.env);

/**
 * The job handlers, on the worker's pool (kernel/worker-db.ts `workerDb`): a module exports `<module>Handlers(workerDb)`
 * and it is spread in here; schedules (`scheduleEvery`) go right after startWorker. None yet.
 */
registerModuleDefinitions();
const reports = await prepareReportWorker(workerDb);
const HANDLERS: Partial<Record<QueueName, JobHandler>> = { ...mappingHandlers(workerDb), ...reports.handlers, ...notificationHandlers(workerDb), ...approvalRecipientHandlers(workerDb) };

const stopWorker = await startWorker(HANDLERS);
// Include requests that were already waiting when the worker was deployed.
await workerDb.transaction(tx => enqueueApprovalRecipients(tx, {}));
// 200 while the queue loops are alive (fetched within 60 s or holding a job), else 503; anything else 404.
const server = Bun.serve({
  hostname: API_HOST,
  port: WORKER_HEALTH_PORT,
  fetch: async (r) => {
    if (r.method !== "GET" || new URL(r.url).pathname !== "/healthz") return new Response(null, { status: 404 });
    return Response.json({ reports: await reports.capabilities() }, { status: workerAlive() ? 200 : 503, headers: { "Cache-Control": "no-store" } });
  },
});
log.info({ url: server.url.href, reportGeneration: reports.generationStatus }, "worker running");

let stopping = false;
/** Take no new job, let the running ones end (25 s at most), close both pools, exit 0. */
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  log.info({ signal }, "shutting down");
  await stopWorker();
  await server.stop(true);
  await closeJobs();
  await workerClient.close();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
