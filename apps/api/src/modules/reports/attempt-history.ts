import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { ReportSendDto } from "@starterkit/shared/contracts/reports";
import type { InTx } from "../../kernel/db";
import { activity } from "../audit";
import { reportSends } from "./schema";
import { projectAttempts } from "./attempt-events";

/** Call only with the current authorized page. One bounded audit read: four start/result pairs and the first check. */
export async function withAttemptHistory(tx: InTx, admitted: ReportSendDto[]): Promise<ReportSendDto[]> {
  if (!admitted.length) return admitted;
  const events = tx.select({ eventId: activity.id, at: activity.at, action: activity.action, after: activity.after })
    .from(activity).where(and(eq(activity.targetType, "report_send"), eq(activity.targetId, sql`${reportSends.id}::text`),
      inArray(activity.action, ["report.send_result", "report.check_delivery"])))
    .orderBy(asc(activity.at), asc(activity.id)).limit(9).as("attempt_events");
  const rows = await tx.select({ id: reportSends.id, at: events.at, action: events.action, after: events.after })
    .from(reportSends).innerJoinLateral(events, sql`true`).where(inArray(reportSends.id, admitted.map(s => s.id)))
    .orderBy(asc(reportSends.id), asc(events.at), asc(events.eventId));
  return admitted.map(send => ({ ...send, attemptHistory: projectAttempts(send.attempts, send.state, rows.filter(row => row.id === send.id)) }));
}
