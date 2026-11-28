// "Waiting for me" in three states, the same on Home and in the queue (D5). The server decides: it checks the
// INBOX_REQUESTS_MAX oldest waiting requests the caller may see and says `totalCapped` when there were more, so a
// capped answer is incomplete whatever it holds; only a complete one has an exact count or says nothing waits.
import type { Page } from "@starterkit/shared/contracts/common";
import { formatNumber } from "@starterkit/ui/lib/format";
import { APPROVALS } from "@/lib/shared/queries";
import { readTable, tableRequest } from "@/lib/shared/table-state";

export type WaitingState = "results" | "empty" | "incomplete";
export const WAITING_LABEL = "Waiting for me";
export const WAITING_HREF = "/approvals?mine=1";
export const ALL_REQUESTS_HREF = "/approvals";

/**
 * The read Home shows: the queue's first page at `?mine=1`, its key and request as useTableQuery builds them (and the
 * server prefetch, reads.waitingForMe), so a decision's invalidation of "approvals" refreshes both and the click-through
 * finds it loaded. Here, not in queries.ts, so it ships with the approvals screens only.
 */
export function waitingRead() {
  const { url } = tableRequest(APPROVALS.path, readTable(new URLSearchParams({ mine: "1" }), APPROVALS.spec), APPROVALS.spec);
  return { key: [APPROVALS.key, url] as const, url };
}

export const waitingState = (p: Pick<Page<unknown>, "total" | "totalCapped">): WaitingState => (p.totalCapped ? "incomplete" : p.total > 0 ? "results" : "empty");
/** The count beside the title: exact when complete, "12+" when incomplete with rows, none for an incomplete zero. */
export const waitingCount = (p: Pick<Page<unknown>, "total" | "totalCapped">) => (p.totalCapped ? (p.total > 0 ? `${formatNumber(p.total)}+` : undefined) : formatNumber(p.total));

export const WAITING_COPY = {
  empty: { title: "Nothing waits for your decision", description: "A request appears here when a change that needs approval names you at its current level." },
  incomplete: {
    title: "More requests may be waiting for you",
    description: "Only the 500 oldest waiting requests you can see were checked. Narrow the results by search or change to check the rest, or open All requests.",
    /** The queue's empty table when none of the checked requests is the caller's: never "Nothing waits". */
    none: "None of the checked requests waits for you",
  },
} as const;
