import { z } from "zod";
import type { Tx } from "../../kernel/db";
import { QUEUES, type JobHandler } from "../../kernel/jobs";
import { sendReport } from "./delivery";
import { makeReport } from "./make";

const jobData = z.strictObject({ spaceId: z.uuid(), fileId: z.uuid() });
const sendJob = z.strictObject({ spaceId:z.uuid(), sendId:z.uuid(), checkId:z.uuid().optional() });
export function reportHandlers(on: Tx) {
  const handle: JobHandler = job => makeReport(on, { ...jobData.parse(job.data), signal: job.signal });
  const send: JobHandler = job => sendReport(on,{ ...sendJob.parse(job.data),signal:job.signal });
  return { [QUEUES.reportMake]: handle, [QUEUES.reportSend]: send };
}
