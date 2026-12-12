import type { ReportSendAttemptDto, ReportSendDto } from "@starterkit/shared/contracts/reports";

type Event = { at: Date; action: string; after: unknown };
const retryDelays = [10, 30, 90] as const;
/** Only recorded upload starts and their first result count; later checks never rewrite an attempt. */
export function projectAttempts(count: number, currentState: ReportSendDto["state"], events: readonly Event[]): ReportSendAttemptDto[] {
  const attempts: ReportSendAttemptDto[] = Array.from({ length: Math.min(4, Math.max(0, count)) }, (_, index) => ({
    ordinal: index + 1, startedAt: null, finishedAt: null, outcome: "unavailable", retryAfterSeconds: null,
  }));
  let lastAt = -Infinity;
  for (const event of events) {
    if (!(event.at instanceof Date) || !Number.isFinite(event.at.getTime()) || event.at.getTime() < lastAt) continue;
    lastAt = event.at.getTime();
    if (event.action === "report.check_delivery") break;
    if (event.action !== "report.send_result" || !event.after || typeof event.after !== "object" || Array.isArray(event.after)) continue;
    const value = event.after as Record<string, unknown>;
    const ordinal = value.state === "sending" || value.state === "queued" ? value.attempt : value.attempts;
    if (typeof ordinal !== "number" || !Number.isInteger(ordinal) || ordinal < 1 || ordinal > attempts.length) continue;
    const attempt = attempts[ordinal - 1]!;
    const at = event.at.toISOString();
    if (value.state === "sending") {
      if (!attempt.startedAt) {
        attempt.startedAt = at;
        if (currentState === "sending" && ordinal === count) attempt.outcome = "sending";
      }
    } else if (attempt.startedAt && !attempt.finishedAt && at >= attempt.startedAt) {
      if (value.state === "queued" && value.retryAfterSeconds === retryDelays[ordinal - 1] && ordinal < 4) {
        attempt.outcome = "retry_queued";
        attempt.retryAfterSeconds = retryDelays[ordinal - 1]!;
      } else if (value.state === "sent" || value.state === "failed" || value.state === "unknown") {
        attempt.outcome = value.state;
      } else continue;
      attempt.finishedAt = at;
    }
  }
  return attempts;
}
