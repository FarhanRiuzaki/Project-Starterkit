"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { ErrorState, ColumnsMenu, DataTable, FilterLayout, FilterSurface, Notice, Panel, Toolbar } from "@starterkit/ui/ds";
import { Button } from "@starterkit/ui/ui/button";
import { Icon } from "@starterkit/ui/ui/icon";
import { AddIcon, FileIcon } from "@starterkit/ui/ui/icons";
import type { ReportConfigurationDto, ReportFileDto } from "@starterkit/shared/contracts/reports";
import { PageHeader } from "@/components/shell/page-header";
import { SavedViewsMenu } from "@/components/saved-views-menu";
import { errorText, isAccessDenied } from "@/lib/client/api";
import { useTableQuery } from "@/lib/client/use-table-query";
import { REPORT_FILE_STATES, reportFiles } from "@/lib/shared/queries";
import { fileColumns, fileStates } from "./report-columns";
import { accessLost, useReportAccess } from "./use-reports";
import { Choice } from "./controls";
import { SavedReports } from "./saved-reports";
import { ReportTabs } from "./report-tabs";

const GenerateDialog = dynamic(() => import("./generate-dialog").then(m => m.GenerateDialog), { ssr: false });

export function ReportsPage({ space }: { space: string }) {
  const access = useReportAccess(space);
  const t = useTableQuery<ReportFileDto,{ q: string; state: string }>(reportFiles(space), access.canView);
  const [generating, setGenerating] = useState<"new" | "once" | ReportConfigurationDto | null>(null);
  const columns = fileColumns(space, access.canDownload, access.canFull);
  if (access.error && !access.canView && !accessLost(access.error)) return <ErrorState title="Couldn’t load report access" cause={errorText(access.error)} onRetry={access.retry} />;
  if (!access.loading && (!access.canView || isAccessDenied(t.query.error))) return <Notice tone="warn">You no longer have access to these reports.</Notice>;
  return <div className="grid min-w-0 gap-section">
    <PageHeader title="Reports" description="Generate files from your report designs and download them here."
      actions={access.canGenerate && <><Button variant="secondary" onClick={() => setGenerating("once")}>Generate report</Button>
        <Button variant="create-solid" onClick={() => setGenerating("new")}><Icon icon={AddIcon} />Add report</Button></>} /><ReportTabs space={space} />
    <SavedReports space={space} generate={setGenerating} />
    <FilterSurface>
      {t.staleError && <Notice live tone="warn">{errorText(t.staleError)}</Notice>}
      <FilterLayout search={{ key: "q", label: "Search reports", placeholder: "Report or design name" }} busy={t.paging.busy}
        values={{ q: t.state.q, state: t.state.state }} defaults={{ q: "", state: "" }} fields={[{ key: "q", label: "Search" },{ key: "state", label: "Status" }]}
        onApply={(v,o) => t.set(v,o)} filters={(draft,patch) => <Choice label="File status" value={draft.state} options={[["","Any status"],...REPORT_FILE_STATES.map(s => [s,fileStates[s].label] as const)]} onChange={state => patch({ state })} />}>
        {({ summary }) => <Panel title="Report files" count={t.count} icon={FileIcon} flush legend={Object.values(fileStates)}
          toolbar={<Toolbar end={<><SavedViewsMenu /><ColumnsMenu columns={columns} hidden={t.hidden} onChange={t.setHidden} /></>}>{null}</Toolbar>}>
          {summary}<DataTable label="Report files" columns={columns} hidden={t.hidden} rows={access.canFull ? t.rows : t.rows.filter(row => row.masking !== "full")} rowKey={r => r.id} loading={t.loading}
            sort={t.sort} onSortChange={t.onSortChange} paging={t.paging}
            empty={{ icon: FileIcon, title: t.state.q || t.state.state ? "No matching files" : "No report files yet", description: "Files appear here when you generate a report or test a draft." }}
            error={t.loadError ? { title: "Couldn’t load report files", cause: errorText(t.loadError), onRetry: () => void t.query.refetch() } : null} />
        </Panel>}
      </FilterLayout>
    </FilterSurface>
    {generating && access.canGenerate && <GenerateDialog space={space} save={generating === "new"} saved={typeof generating === "object" ? generating : undefined} close={() => setGenerating(null)} />}
  </div>;
}
