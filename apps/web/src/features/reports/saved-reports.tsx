"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Page } from "@starterkit/shared/contracts/common";
import type { ReportConfigurationDto } from "@starterkit/shared/contracts/reports";
import { ActionMenu, DataTable, Panel, type Column } from "@starterkit/ui/ds";
import { formatDateTime } from "@starterkit/ui/lib/format";
import { Button } from "@starterkit/ui/ui/button";
import { FileIcon } from "@starterkit/ui/ui/icons";
import { api, errorText } from "@/lib/client/api";
import { reportConfigurations, reportRoot, REPORTS_KEY } from "@/lib/shared/queries";
import { accessLost, reportHref, useReportAccess, useReportRead } from "./use-reports";

const ConfirmActionDialog = dynamic(() => import("@starterkit/ui/ds").then(m => m.ConfirmActionDialog), { ssr: false });

export function SavedReports({ space, generate }: { space: string; generate: (report: ReportConfigurationDto) => void }) {
  const access = useReportAccess(space);
  const client = useQueryClient();
  const [removing, setRemoving] = useState<ReportConfigurationDto | null>(null);
  const [page, setPage] = useState(1), [size, setSize] = useState(15);
  const query = useReportRead<Page<ReportConfigurationDto>>(reportConfigurations(space, page, size), access.canView);
  const data = access.canView && !accessLost(query.error) ? query.data : undefined;
  const columns: Column<ReportConfigurationDto>[] = [
    { key: "name", header: "Report", mobile: "title", cell: r => r.name },
    { key: "design", header: "Design", mobile: "meta", cell: r => <Link className="font-medium text-fg hover:underline"
      href={reportHref(space) + "/templates/" + r.templateId}>{r.templateName}{r.archivedDesign ? " (archived)" : ""}</Link> },
    { key: "masking", header: "File data", mobile: "meta", cell: r => r.masking === "full" ? "Full data" : "Masked" },
    { key: "created", header: "Added", mobile: "meta", cell: r => formatDateTime(Date.parse(r.createdAt)) },
  ];
  if (access.canGenerate) columns.push({ key: "actions", header: "Actions", mobile: "meta", cell: r => <div className="flex flex-wrap gap-2">
    <Button variant="secondary" size="sm" disabled={r.archivedDesign} onClick={() => generate(r)}>Generate</Button>
  </div> });
  return <Panel title="My reports" icon={FileIcon} count={data?.total} flush>
    <DataTable label="My reports" columns={columns} rows={data?.items.filter(r => r.masking !== "full" || access.canFull) ?? []}
      rowKey={r => r.id} rowActions={access.canGenerate ? r => <ActionMenu label={`Actions for ${r.name}`}
        actions={[{ id: "remove", label: "Remove report", destructive: true, onSelect: () => setRemoving(r) }]} /> : undefined} loading={query.isPending}
      paging={{ mode: "server", page, pageSize: size, total: data?.total ?? 0, pageSizes: [15, 25, 50, 100],
        onPageChange: setPage, onPageSizeChange: n => { setPage(1); setSize(n); } }}
      empty={{ icon: FileIcon, title: "No saved reports yet", description: "Add a report to reuse its design and parameters." }}
      error={query.error ? { title: "Couldn’t load saved reports", cause: errorText(query.error), onRetry: () => void query.refetch() } : null} />
    {removing && <ConfirmActionDialog open destructive auditFields={false} title="Remove saved report?" description={removing.name}
      impact={["Removes the saved settings from your library. Previously generated files remain available in history."]}
      reasons={[]} actionLabel="Remove report" onOpenChange={open => { if (!open) setRemoving(null); }}
      onConfirm={async () => {
        await api(reportRoot(space) + "/configurations/" + removing.id, { method: "DELETE" });
        if (data?.items.length === 1 && page > 1) setPage(page - 1);
        await client.invalidateQueries({ queryKey: REPORTS_KEY });
      }} />}
  </Panel>;
}
