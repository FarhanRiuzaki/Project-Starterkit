"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ReportDestinationDto } from "@starterkit/shared/contracts/reports";
import {
  ActionMenu,
  ColumnsMenu,
  ConfirmActionDialog,
  DataTable,
  FilterLayout,
  FilterSurface,
  Notice,
  Panel,
  Toolbar,
  type Column,
} from "@starterkit/ui/ds";
import { Button } from "@starterkit/ui/ui/button";
import { Icon } from "@starterkit/ui/ui/icon";
import { AddIcon, FileIcon } from "@starterkit/ui/ui/icons";
import { SavedViewsMenu } from "@/components/saved-views-menu";
import { PageHeader } from "@/components/shell/page-header";
import { api, errorText } from "@/lib/client/api";
import { useTableQuery } from "@/lib/client/use-table-query";
import { REPORTS_KEY, reportDestinations } from "@/lib/shared/queries";
import { DestinationDialog } from "./destination-dialog";
import { ReportTabs } from "./report-tabs";
import { accessLost, useReportAccess } from "./use-reports";

export function DestinationsPage({ space }: { space: string }) {
  const access = useReportAccess(space),
    client = useQueryClient();
  const t = useTableQuery<ReportDestinationDto, { q: string }>(reportDestinations(space), access.canManageDestinations);
  const [edit, setEdit] = useState<ReportDestinationDto | "new" | null>(null),
    [remove, setRemove] = useState<ReportDestinationDto | null>(null);
  const refresh = () => client.invalidateQueries({ queryKey: REPORTS_KEY });
  if ((!access.loading && !access.canManageDestinations) || accessLost(t.query.error))
    return <Notice tone="warn">Destination management is unavailable.</Notice>;
  const columns: Column<ReportDestinationDto>[] = [
    { key: "name", header: "Destination", mobile: "title", sortable: true, cell: (r) => r.name },
    { key: "host", header: "Host", mobile: "meta", cell: (r) => r.host + ":" + r.port },
    { key: "directory", header: "Directory", mobile: "meta", cell: (r) => <span className="wrap-anywhere">{r.directory}</span> },
  ];
  return (
    <div className="grid min-w-0 gap-section">
      <PageHeader
        title="Report destinations"
        description="Manage SFTP destinations for this space."
        actions={
          <Button variant="create-solid" onClick={() => setEdit("new")}>
            <Icon icon={AddIcon} />
            New destination
          </Button>
        }
      />
      <ReportTabs space={space} destinations />
      <FilterSurface>
        {t.staleError && (
          <Notice tone="warn" live>
            {errorText(t.staleError)}
          </Notice>
        )}
        <FilterLayout
          search={{ key: "q", label: "Search destinations", placeholder: "Destination name" }}
          busy={t.paging.busy}
          values={{ q: t.state.q }}
          defaults={{ q: "" }}
          fields={[{ key: "q", label: "Search" }]}
          onApply={(v, o) => t.set(v, o)}
          filters={() => null}
        >
          {({ summary }) => (
            <Panel
              title="Destinations"
              count={t.count}
              flush
              icon={FileIcon}
              toolbar={
                <Toolbar
                  end={
                    <>
                      <SavedViewsMenu />
                      <ColumnsMenu columns={columns} hidden={t.hidden} onChange={t.setHidden} />
                    </>
                  }
                >
                  {null}
                </Toolbar>
              }
            >
              {summary}
              <DataTable
                label="Report destinations"
                columns={columns}
                hidden={t.hidden}
                rows={t.rows}
                rowKey={(r) => r.id}
                rowActions={r => <ActionMenu label={`Actions for ${r.name}`} actions={[
                  { id:"edit",label:"Edit destination",onSelect:()=>setEdit(r) },
                  { id:"delete",label:"Delete destination",destructive:true,onSelect:()=>setRemove(r) },
                ]} />}
                loading={t.loading}
                sort={t.sort}
                onSortChange={t.onSortChange}
                paging={t.paging}
                empty={{
                  icon: FileIcon,
                  title: t.state.q ? "No matching destinations" : "No destinations yet",
                  description: "Add a destination for manual report delivery.",
                }}
                error={
                  t.loadError
                    ? { title: "Couldn’t load destinations", cause: errorText(t.loadError), onRetry: () => void t.query.refetch() }
                    : null
                }
              />
            </Panel>
          )}
        </FilterLayout>
      </FilterSurface>
      {edit && <DestinationDialog space={space} value={edit === "new" ? undefined : edit} saved={refresh} close={() => setEdit(null)} />}
      {remove && (
        <ConfirmActionDialog
          open
          onOpenChange={(v) => {
            if (!v) setRemove(null);
          }}
          destructive
          auditFields={false}
          reasons={[]}
          title="Delete destination?"
          description="Queued sends and delivery checks will lose access to this destination."
          impact={[remove.name]}
          actionLabel="Delete destination"
          onConfirm={async () => {
            await api(reportDestinations(space).path + "/" + remove.id, { method: "DELETE" });
            await refresh();
          }}
        />
      )}
    </div>
  );
}
