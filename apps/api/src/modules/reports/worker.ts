import { z } from "zod";
import type { Tx } from "../../kernel/db";
import { QUEUES, type JobHandler } from "../../kernel/jobs";
import { makeReport } from "./make";

const jobData = z.strictObject({ spaceId: z.uuid(), fileId: z.uuid() });
export function reportHandlers(on: Tx) {
  const handle: JobHandler = job => makeReport(on, { ...jobData.parse(job.data), signal: job.signal });
  return { [QUEUES.reportMake]: handle };
}
