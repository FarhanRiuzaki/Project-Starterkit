import { encryptionKey, reportConfig } from "../../kernel/config";
import { QUEUES, type JobHandler, type QueueName } from "../../kernel/jobs";
import type { Tx } from "../../kernel/db";
import { reportHandlers } from "./worker";
import { reportVolume } from "./volume";
import { probePdf } from "./write-pdf";
import type { ReportCapabilities } from "./readiness";

export async function prepareReportWorker(on: Tx) {
  const volume = await reportVolume(false, on);
  const generate = !!volume && (await reportVolume(true, on))?.id === volume.id && await probePdf();
  let checkDelivery = false;
  try { checkDelivery = !!encryptionKey() && reportConfig().REPORT_SFTP_ALLOWED_HOSTS.length > 0; } catch { /* Optional delivery credentials. */ }
  const all = reportHandlers(on);
  const handlers: Partial<Record<QueueName, JobHandler>> = {};
  if (generate) handlers[QUEUES.reportMake] = all[QUEUES.reportMake];
  if (checkDelivery) handlers[QUEUES.reportSend] = async job => {
    // A read-only check compares remote evidence. An ordinary send needs the original mounted storage.
    // Its durable queued reservation is picked up by the janitor after reconnection.
    if (!(job.data as { checkId?: string }).checkId && (!volume || (await reportVolume(false, on))?.id !== volume.id)) return;
    await all[QUEUES.reportSend](job);
  };
  async function capabilities(): Promise<ReportCapabilities> {
    const current = volume && await reportVolume(false, on);
    const shared = current?.id === volume?.id && !!current;
    return { storage: shared ? current.id : null, generate: shared && generate && (await reportVolume(true, on))?.id === current.id, deliver: shared && checkDelivery, checkDelivery };
  }
  const generationStatus = generate ? "ready" : reportConfig().REPORT_ROOT?.trim() ? "unavailable" : "disabled";
  return { handlers, capabilities, generationStatus };
}
