import { encryptionKey, reportConfig } from "../../kernel/config";
import { QUEUES, type JobHandler, type QueueName } from "../../kernel/jobs";
import type { Tx } from "../../kernel/db";
import { reportHandlers } from "./worker";
import { probeWorkerStorage, reportVolume } from "./volume";
import { probePdf } from "./write-pdf";
import type { ReportCapabilities } from "./readiness";

export async function prepareReportWorker(on: Tx) {
  const configured = !!reportConfig().REPORT_ROOT?.trim();
  const renderer = configured && await probePdf();
  let checkDelivery = false;
  try { checkDelivery = !!encryptionKey() && reportConfig().REPORT_SFTP_ALLOWED_HOSTS.length > 0; } catch { /* Optional delivery credentials. */ }
  const all = reportHandlers(on);
  const handlers: Partial<Record<QueueName, JobHandler>> = {};
  if (renderer) handlers[QUEUES.reportMake] = all[QUEUES.reportMake];
  if (checkDelivery) handlers[QUEUES.reportSend] = async job => {
    // A read-only check compares remote evidence. An ordinary send needs the original mounted storage.
    // Its durable queued reservation is picked up by the janitor after reconnection.
    if (!(job.data as { checkId?: string }).checkId && !await reportVolume(false, on)) return;
    await all[QUEUES.reportSend](job);
  };
  type Storage = Awaited<ReturnType<typeof probeWorkerStorage>>;
  let pending: Promise<Storage> | undefined;
  function currentStorage() {
    if (!configured) return null;
    // While a pool slot or the filesystem is busy, all health requests share one bounded answer.
    // Keep the settled negative answer until the underlying operation releases its resources.
    pending ??= new Promise<Storage>(resolve => {
      const timer = setTimeout(() => resolve(null), 250);
      void probeWorkerStorage(on, renderer).then(resolve, () => resolve(null)).finally(() => {
        clearTimeout(timer);
        pending = undefined;
      });
    });
    return pending;
  }

  async function capabilities(): Promise<ReportCapabilities> {
    const storage = await currentStorage();
    return { storage: storage?.id ?? null, generate: storage?.writable ?? false, deliver: !!storage && checkDelivery, checkDelivery };
  }
  const generationStatus = renderer ? "awaiting-storage" : configured ? "unavailable" : "disabled";
  return { handlers, capabilities, generationStatus };
}
