"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { type Column, ColumnsMenu, DataTable, FilterLayout, FilterSearch, FilterSurface, Notice, Panel, RelativeTime, StatusChip, Toolbar } from "@starterkit/ui/ds";
import { Button } from "@starterkit/ui/ui/button";
import { Icon } from "@starterkit/ui/ui/icon";
import { AddIcon, BranchIcon, SpinnerIcon } from "@starterkit/ui/ui/icons";
import { toast } from "@starterkit/ui/ui/toast";
import type { WorkflowDetailDto, WorkflowRowDto } from "@starterkit/shared/contracts/workflows";
import { SavedViewsMenu } from "@/components/saved-views-menu";
import { PageHeader } from "@/components/shell/page-header";
import { api, errorText } from "@/lib/client/api";
import { useAuth } from "@/lib/client/auth-context";
import { useTableQuery } from "@/lib/client/use-table-query";
import { statusChip } from "@/lib/shared/categories";
import { WORKFLOWS } from "@/lib/shared/queries";
import { LevelDots, newLevel } from "./levels-editor";
import { workflowPage } from "./use-approvals";

const LINK = "font-medium text-fg hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";
const FILTER_DEFAULTS = { q: "" };
const FILTER_FIELDS = [{ key: "q", label: "Search" }] as const;

/** "Checker · Finance head", or how many levels when they have no names. */
export const levelsText = (r: Pick<WorkflowRowDto, "levels" | "levelNames">) => {
  const named = r.levelNames.filter((n) => n.trim());
  return named.length === r.levels && named.length ? named.join(" · ") : `${r.levels} ${r.levels === 1 ? "level" : "levels"}`;
};
/** Its live version, or Not live; archived wins. */
export const liveChip = (r: Pick<WorkflowRowDto, "archived" | "published">) =>
  r.archived ? statusChip("archived", "Archived") : r.published ? statusChip("live", `Version ${r.published.version}`) : statusChip("not_live", "Not live");

export const LIBRARY_COLUMNS: Column<WorkflowRowDto>[] = [
  { key: "name", header: "Workflow", sortable: true, mobile: "title", className: "min-w-56", cell: (r) => (
    <span className="grid min-w-0">
      <Link href={workflowPage(r.id)} className={LINK}>{r.name}</Link>
      {r.open && <span className="text-caption text-fg-3">{r.open.status === "in_review" ? `Version ${r.open.version} waits for approval` : `Draft ${r.open.version}`}</span>}
    </span>
  ) },
  { key: "levels", header: "Levels", mobile: "meta", className: "min-w-40", cell: (r) => (
    <span className="flex min-w-0 items-center gap-2"><LevelDots n={Math.max(1, r.levels)} muted={!r.published} /><span className="truncate" title={levelsText(r)}>{levelsText(r)}</span></span>
  ) },
  { key: "live", header: "Live", mobile: "meta", className: "whitespace-nowrap", cell: (r) => { const c = liveChip(r); return <StatusChip health={c.health} label={c.label} />; } },
  { key: "usedBy", header: "Used by", mobile: "meta", cell: (r) => (r.bindings
    ? <Link href={`${workflowPage(r.id)}#used-by`} className={LINK}>{r.bindings} {r.bindings === 1 ? "change" : "changes"}</Link>
    : <span className="text-fg-3">Not used</span>) },
  { key: "updatedAt", header: "Changed", sortable: true, mobile: "meta", className: "whitespace-nowrap", cell: (r) => <RelativeTime at={Date.parse(r.updatedAt)} /> },
];

/**
 * The workflow library (DEC-052): named chains of levels that the approval rules pick for a module's change. New
 * workflow saves a draft at once and opens it, so nothing typed is lost.
 */
export function LibraryPage() {
  const router = useRouter();
  const { can } = useAuth();
  const t = useTableQuery<WorkflowRowDto, { q: string }>(WORKFLOWS);
  const [busy, setBusy] = useState(false);
  async function create() {
    setBusy(true);
    try {
      const w = await api<WorkflowDetailDto>("/api/workflows", { method: "POST", body: JSON.stringify({ spec: { name: "", levels: [newLevel()] } }) });
      router.push(workflowPage(w.id));
    } catch (e) { toast.error(errorText(e)); setBusy(false); }
  }
  return (
    <div className="grid gap-section">
      <PageHeader title="Workflows" description="Approval chains, level by level, that the approval rules pick for a change."
        actions={can("workflow.manage") ? <Button type="button" variant="create-solid" onClick={() => void create()} disabled={busy} aria-busy={busy || undefined}><Icon icon={busy ? SpinnerIcon : AddIcon} className={busy ? "motion-safe:animate-spin" : undefined} />New workflow</Button> : undefined} />
      <FilterSurface>
        {t.staleError && <Notice tone="warn" live>Couldn&apos;t refresh the workflows; showing the ones loaded before. {errorText(t.staleError)}</Notice>}
        <FilterLayout busy={t.paging.busy} values={{ q: t.state.q }} defaults={FILTER_DEFAULTS} fields={FILTER_FIELDS} onApply={(values, options) => t.set(values, options)}
          filters={(draft, patch) => <FilterSearch label="Search workflows" value={draft.q} onChange={(q) => patch({ q })} placeholder="Name" />}>
          {({ summary }) => (
            <Panel toolbar={<Toolbar end={<><SavedViewsMenu /><ColumnsMenu columns={LIBRARY_COLUMNS} hidden={t.hidden} onChange={t.setHidden} /></>}>{null}</Toolbar>}
              flush icon={BranchIcon} title="All workflows" count={t.count}>
              {summary}
              <DataTable label="Workflows" columns={LIBRARY_COLUMNS} hidden={t.hidden} rows={t.rows} rowKey={(r) => r.id} loading={t.loading}
                sort={t.sort} onSortChange={t.onSortChange} paging={t.paging}
                error={t.loadError ? { title: "Couldn't load workflows", cause: errorText(t.loadError), onRetry: () => void t.query.refetch() } : null}
                empty={t.state.q
                  ? { icon: BranchIcon, title: "No workflows match", description: "Change the search, or clear it to see every workflow." }
                  : { icon: BranchIcon, title: "No workflows yet", description: "A workflow appears here once a workflow manager creates one. Until a rule picks one, changes need no approval." }} />
            </Panel>
          )}
        </FilterLayout>
      </FilterSurface>
    </div>
  );
}
