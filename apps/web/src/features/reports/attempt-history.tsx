import type { ReportSendDto } from "@starterkit/shared/contracts/reports";
import { Disclosure } from "@starterkit/ui/ds";
import { formatDateTime } from "@starterkit/ui/lib/format";

const outcomes = { sending: "Sending", retry_queued: "Retry queued", sent: "Sent", failed: "Failed", unknown: "Unknown", unavailable: "Attempt history unavailable" };
export function AttemptHistory({ send }: { send: ReportSendDto }) {
  return <Disclosure summary="View attempts" className="min-w-0">
    {send.attemptHistory.length ? <ol aria-label="Upload attempts" className="grid gap-3 py-2 text-body-sm">
      {send.attemptHistory.map(attempt => <li key={attempt.ordinal} className="grid gap-1">
        <span className="font-medium">Attempt {attempt.ordinal} · {outcomes[attempt.outcome]}</span>
        {attempt.startedAt && <span>Started {formatDateTime(Date.parse(attempt.startedAt))}</span>}
        {attempt.finishedAt && <span>Result recorded {formatDateTime(Date.parse(attempt.finishedAt))}</span>}
        {attempt.retryAfterSeconds && <span>Retry scheduled after {attempt.retryAfterSeconds} seconds.</span>}
        {attempt.outcome === "unavailable" && <span className="text-fg-3">The original records are unavailable or incomplete.</span>}
      </li>)}
    </ol> : <p className="py-2 text-body-sm text-fg-3">No upload attempts yet.</p>}
    {send.checkedAt && <p className="text-body-sm text-fg-3">Last checked {formatDateTime(Date.parse(send.checkedAt))}. See the current result for the latest check.</p>}
  </Disclosure>;
}
