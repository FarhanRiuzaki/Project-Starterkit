"use client";

import { useEffect, useRef } from "react";
import { ColumnsMenu, DataTable, FilterChecks, FilterLayout, FilterSearch, FilterSurface, Notice, Panel, Toolbar } from "@starterkit/ui/ds";
import { SuccessIcon } from "@starterkit/ui/ui/icons";
import type { ApprovalRowDto } from "@starterkit/shared/contracts/approvals";
import { REQUEST_STATUS_LABEL, REQUEST_STATUSES } from "@starterkit/shared/workflows";
import { SavedViewsMenu } from "@/components/saved-views-menu";
import { PageHeader } from "@/components/shell/page-header";
import { errorText } from "@/lib/client/api";
import { useTableQuery } from "@/lib/client/use-table-query";
import { type ApprovalFilters, APPROVALS } from "@/lib/shared/queries";
import { withCounts } from "@/lib/shared/table-state";
import { APPROVAL_COLUMNS } from "./approval-columns";
import { rememberOpen, useQueueReturn } from "./queue-return";
import { REQUEST_LEGEND } from "./use-approvals";
import { IncompleteNotice } from "./waiting-for-me";
import { WAITING_COPY, WAITING_LABEL as MINE_LABEL, waitingCount, waitingState } from "./waiting";

const FILTER_DEFAULTS: ApprovalFilters = { q: "", status: "", trigger: "", mine: "" };
const LINK = "font-medium text-fg underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";
/** Opens the list's Filters (FilterLayout's own launcher, at every width). */
const openFilters = () => document.querySelector<HTMLElement>("[data-slot=filter-launcher] button")?.click();
const statusLabel = (v: string) => REQUEST_STATUS_LABEL[v as keyof typeof REQUEST_STATUS_LABEL] ?? v;
const STATUS_OPTIONS = REQUEST_STATUSES.map((s) => ({ value: s, label: REQUEST_STATUS_LABEL[s] }));
/** A trigger's filter value (`module.kind`) as the inbox names it: the label of its rows, else as sent. */
const triggerOptions = (rows: readonly ApprovalRowDto[], counts: Record<string, number> | undefined) => {
  const label = new Map(rows.map((r) => [`${r.module}.${r.kind}`, r.trigger]));
  return Object.keys(counts ?? {}).sort().map((value) => ({ value, label: label.get(value) ?? value }));
};

/** The no-match hint: under Waiting for me, unticking it shows every request the caller may see. */
export const noMatchText = (mine: boolean) => (mine ? `Change the search or filters, or untick ${MINE_LABEL} to show every request.` : "Change the search or filters, or clear them to see every request.");

/**
 * The approvals inbox (DEC-052): the requests the caller may see, oldest first; each opens its own page to decide it.
 * Waiting for me is complete (exact count, or "Nothing waits") or incomplete (D5: said in words, with Narrow and All
 * requests); coming back from a request restores the place in the list (D4, queue-return.ts).
 */
export function ApprovalsPage() {
  const t = useTableQuery<ApprovalRowDto, ApprovalFilters>(APPROVALS);
  const f = t.state;
  const mine = f.mine === "1";
  const filtered = !!(f.q || f.status || f.trigger);
  const view = mine ? MINE_LABEL : "All requests";
  const d = t.query.data;
  // rows kept from other criteria while these load: nothing about these criteria is known yet (no "Nothing waits")
  const pending = t.query.isPlaceholderData;
  const incomplete = mine && !!d && !pending && waitingState(d) === "incomplete";
  const root = useRef<HTMLDivElement>(null);
  useQueueReturn(!t.loading && !t.query.isFetching && !!d, t.rows, root);
  // a page past the end with no rows at all (the last ones decided): page 1, the other filters kept
  const noneLeft = !!d && !pending && !t.query.isFetching && d.total === 0 && f.page > 1;
  const { set } = t;
  useEffect(() => { if (noneLeft) set({ page: 1 }, { history: "replace" }); }, [noneLeft, set]);
  const fields = [
    { key: "q", label: "Search" }, { key: "mine", label: "Show", format: () => MINE_LABEL },
    { key: "status", label: "Status", multiple: true, format: statusLabel },
    { key: "trigger", label: "Change", multiple: true, format: (v: string) => triggerOptions(t.rows, t.facets?.trigger).find((o) => o.value === v)?.label ?? v },
  ] as const;
  return (
    <div ref={root} className="grid gap-section">
      <PageHeader title="Approvals" description="Changes that wait for a decision, and the ones decided before." />
      <FilterSurface>
      {t.staleError && <Notice tone="warn" live>Couldn&apos;t refresh the approvals; showing the ones loaded before. {errorText(t.staleError)}</Notice>}
      {incomplete && <IncompleteNotice narrow={<button type="button" className={LINK} onClick={openFilters}>Narrow the results</button>} />}
      {t.viewNotRemembered && <Notice>This filter selection works at this URL, but is too long to remember in navigation. Save a named view to reopen it.</Notice>}
      <FilterLayout<ApprovalFilters> busy={t.paging.busy} values={{ q: f.q, status: f.status, trigger: f.trigger, mine: f.mine }} defaults={FILTER_DEFAULTS} fields={fields}
        onApply={(values, options) => t.set(values, options)} filters={(draft, patch) => <>
          <FilterSearch label="Search approvals" value={draft.q} onChange={(q) => patch({ q })} placeholder="What it changes" />
          <FilterChecks label="Show" value={draft.mine} options={[{ value: "1", label: MINE_LABEL }]} onChange={(m) => patch({ mine: m ? "1" : "" })} />
          <FilterChecks label="Status" value={draft.status} options={withCounts(STATUS_OPTIONS, t.facets?.status)} onChange={(status) => patch({ status })} />
          <FilterChecks label="Change" value={draft.trigger} options={withCounts(triggerOptions(t.rows, t.facets?.trigger), t.facets?.trigger)} onChange={(trigger) => patch({ trigger })} />
        </>}>
      {({ summary }) => <div className="contents" onClickCapture={(e) => rememberOpen(e, view)}><Panel toolbar={<Toolbar end={<><SavedViewsMenu /><ColumnsMenu columns={APPROVAL_COLUMNS} hidden={t.hidden} onChange={t.setHidden} /></>}>{null}</Toolbar>}
        flush icon={SuccessIcon} title={view} count={mine && d ? (pending ? undefined : waitingCount(d)) : t.count} legend={REQUEST_LEGEND}>
        {summary}
        <DataTable label="Approval requests" rowHeight="identity" columns={APPROVAL_COLUMNS} hidden={t.hidden} rows={t.rows} rowKey={(r) => r.id} loading={t.loading}
          sort={t.sort} onSortChange={t.onSortChange} paging={t.paging}
          error={t.loadError ? { title: "Couldn't load approvals", cause: errorText(t.loadError), onRetry: () => void t.query.refetch() } : null}
          empty={pending
            ? { icon: SuccessIcon, title: "Loading the requests that match…", description: "They are listed here once they have loaded." }
            : incomplete
            ? { icon: SuccessIcon, title: WAITING_COPY.incomplete.none, description: "More may be waiting past the 500 checked. Narrow the results or open All requests." }
            : filtered
            ? { icon: SuccessIcon, title: "No requests match", description: noMatchText(mine) }
            : mine
              ? { icon: SuccessIcon, ...WAITING_COPY.empty }
              : { icon: SuccessIcon, title: "No requests yet", description: "A request appears here once someone asks for a change that a workflow must approve." }} />
      </Panel></div>}
      </FilterLayout>
      </FilterSurface>
    </div>
  );
}
