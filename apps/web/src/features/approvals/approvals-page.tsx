"use client";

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
import { REQUEST_LEGEND } from "./use-approvals";

const FILTER_DEFAULTS: ApprovalFilters = { q: "", status: "", trigger: "", mine: "" };
const MINE_LABEL = "Waiting for me";
const statusLabel = (v: string) => REQUEST_STATUS_LABEL[v as keyof typeof REQUEST_STATUS_LABEL] ?? v;
const STATUS_OPTIONS = REQUEST_STATUSES.map((s) => ({ value: s, label: REQUEST_STATUS_LABEL[s] }));
/** A trigger's filter value (`module.kind`) as the inbox names it: the label of its rows, else as sent. */
const triggerOptions = (rows: readonly ApprovalRowDto[], counts: Record<string, number> | undefined) => {
  const label = new Map(rows.map((r) => [`${r.module}.${r.kind}`, r.trigger]));
  return Object.keys(counts ?? {}).sort().map((value) => ({ value, label: label.get(value) ?? value }));
};

/** The no-match hint: under Waiting for me, unticking it shows every request the caller may see. */
export const noMatchText = (mine: boolean) => (mine ? `Change the search or filters, or untick ${MINE_LABEL} to show every request.` : "Change the search or filters, or clear them to see every request.");

/** The approvals inbox (DEC-052): the requests the caller may see, oldest first; each opens its own page to decide it. */
export function ApprovalsPage() {
  const t = useTableQuery<ApprovalRowDto, ApprovalFilters>(APPROVALS);
  const f = t.state;
  const mine = f.mine === "1";
  const filtered = !!(f.q || f.status || f.trigger);
  const fields = [
    { key: "q", label: "Search" }, { key: "mine", label: "Show", format: () => MINE_LABEL },
    { key: "status", label: "Status", multiple: true, format: statusLabel },
    { key: "trigger", label: "Change", multiple: true, format: (v: string) => triggerOptions(t.rows, t.facets?.trigger).find((o) => o.value === v)?.label ?? v },
  ] as const;
  return (
    <div className="grid gap-section">
      <PageHeader title="Approvals" description="Changes that wait for a decision, and the ones decided before." />
      <FilterSurface>
      {t.staleError && <Notice tone="warn" live>Couldn&apos;t refresh the approvals; showing the ones loaded before. {errorText(t.staleError)}</Notice>}
      {t.viewNotRemembered && <Notice>This filter selection works at this URL, but is too long to remember in navigation. Save a named view to reopen it.</Notice>}
      <FilterLayout<ApprovalFilters> busy={t.paging.busy} values={{ q: f.q, status: f.status, trigger: f.trigger, mine: f.mine }} defaults={FILTER_DEFAULTS} fields={fields}
        onApply={(values, options) => t.set(values, options)} filters={(draft, patch) => <>
          <FilterSearch label="Search approvals" value={draft.q} onChange={(q) => patch({ q })} placeholder="What it changes" />
          <FilterChecks label="Show" value={draft.mine} options={[{ value: "1", label: MINE_LABEL }]} onChange={(m) => patch({ mine: m ? "1" : "" })} />
          <FilterChecks label="Status" value={draft.status} options={withCounts(STATUS_OPTIONS, t.facets?.status)} onChange={(status) => patch({ status })} />
          <FilterChecks label="Change" value={draft.trigger} options={withCounts(triggerOptions(t.rows, t.facets?.trigger), t.facets?.trigger)} onChange={(trigger) => patch({ trigger })} />
        </>}>
      {({ summary }) => <Panel toolbar={<Toolbar end={<><SavedViewsMenu /><ColumnsMenu columns={APPROVAL_COLUMNS} hidden={t.hidden} onChange={t.setHidden} /></>}>{null}</Toolbar>}
        flush icon={SuccessIcon} title={mine ? MINE_LABEL : "All requests"} count={t.count} legend={REQUEST_LEGEND}>
        {summary}
        <DataTable label="Approval requests" rowHeight="identity" columns={APPROVAL_COLUMNS} hidden={t.hidden} rows={t.rows} rowKey={(r) => r.id} loading={t.loading}
          sort={t.sort} onSortChange={t.onSortChange} paging={t.paging}
          error={t.loadError ? { title: "Couldn't load approvals", cause: errorText(t.loadError), onRetry: () => void t.query.refetch() } : null}
          empty={filtered
            ? { icon: SuccessIcon, title: "No requests match", description: noMatchText(mine) }
            : mine
              ? { icon: SuccessIcon, title: "Nothing waits for your decision", description: "A request appears here when a change that needs approval names you at its current level." }
              : { icon: SuccessIcon, title: "No requests yet", description: "A request appears here once someone asks for a change that a workflow must approve." }} />
      </Panel>}
      </FilterLayout>
      </FilterSurface>
    </div>
  );
}
