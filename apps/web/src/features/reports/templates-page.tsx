"use client";

import Link from "next/link";
import { ErrorState, ColumnsMenu, DataTable, FilterLayout, FilterSurface, Notice, Panel, Toolbar } from "@starterkit/ui/ds";
import { Button } from "@starterkit/ui/ui/button";
import { Icon } from "@starterkit/ui/ui/icon";
import { FileIcon, AddIcon } from "@starterkit/ui/ui/icons";
import type { ReportTemplateDto } from "@starterkit/shared/contracts/reports";
import { PageHeader } from "@/components/shell/page-header";
import { SavedViewsMenu } from "@/components/saved-views-menu";
import { errorText, isAccessDenied } from "@/lib/client/api";
import { useTableQuery } from "@/lib/client/use-table-query";
import { reportTemplates } from "@/lib/shared/queries";
import { templateColumns, templateStates } from "./report-columns";
import { accessLost, reportHref, useReportAccess } from "./use-reports";
import { ReportTabs } from "./report-tabs";

export function TemplatesPage({ space }: { space: string }) {
  const access = useReportAccess(space);
  const list = reportTemplates(space);
  const t = useTableQuery<ReportTemplateDto,{ q: string }>(list, access.canView);
  const columns = templateColumns(space);
  if (access.error && !access.canView && !accessLost(access.error)) return <ErrorState title="Couldn’t load report access" cause={errorText(access.error)} onRetry={access.retry} />;
  if (!access.loading && (!access.canView || isAccessDenied(t.query.error))) return <Notice tone="warn">You no longer have access to these templates.</Notice>;
  return <div className="grid min-w-0 gap-section">
    <PageHeader title="Reports" description="Report designs define the columns, layout and format of each file." actions={access.canEdit ? <Button variant="create-solid" asChild><Link href={reportHref(space) + "/templates/new"}><Icon icon={AddIcon} />New report design</Link></Button> : undefined} />
    <ReportTabs space={space} templates />
    <FilterSurface>
      {t.staleError && <Notice tone="warn" live>{errorText(t.staleError)}</Notice>}
      <FilterLayout search={{ key: "q", label: "Search report designs", placeholder: "Name" }} busy={t.paging.busy} values={{ q: t.state.q }} defaults={{ q: "" }}
        fields={[{ key: "q", label: "Search" }]} onApply={(v,o) => t.set(v,o)} filters={() => null}>
        {({ summary }) => <Panel title="All report designs" icon={FileIcon} count={t.count} flush legend={templateStates}
          toolbar={<Toolbar end={<><SavedViewsMenu /><ColumnsMenu columns={columns} hidden={t.hidden} onChange={t.setHidden} /></>}>{null}</Toolbar>}>
          {summary}<DataTable label="Report designs" columns={columns} hidden={t.hidden} rows={t.rows} rowKey={r => r.id} loading={t.loading}
            sort={t.sort} onSortChange={t.onSortChange} paging={t.paging}
            empty={{ icon: FileIcon, title: t.state.q ? "No matching designs" : "No report designs yet", description: "Create a design to choose the dataset, columns and file format." }}
            error={t.loadError ? { title: "Couldn’t load report designs", cause: errorText(t.loadError), onRetry: () => void t.query.refetch() } : null} />
        </Panel>}
      </FilterLayout>
    </FilterSurface>
  </div>;
}
