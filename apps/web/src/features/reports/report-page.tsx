"use client";

import { ErrorState, Notice, Panel, StatusChip } from "@starterkit/ui/ds";
import { LoadingShape } from "@/components/route-skeleton";
import { useDelayedFlag } from "@starterkit/ui/motion";
import { REPORT_DETAIL_SHAPE } from "./shapes";
import { Button } from "@starterkit/ui/ui/button";
import { formatBytes, formatDateTime, formatNumber } from "@starterkit/ui/lib/format";
import type { ReportFileDto } from "@starterkit/shared/contracts/reports";
import { PageHeader } from "@/components/shell/page-header";
import { errorText } from "@/lib/client/api";
import { reportFile } from "@/lib/shared/queries";
import { SendsPanel } from "./sends-panel";
import { fileStates } from "./report-columns";
import { accessLost, reportHref, useReportAccess, useReportRead } from "./use-reports";

export function ReportPage({ space, id }: { space: string; id: string }) {
  const access = useReportAccess(space);
  const read = reportFile(space,id);
  const q = useReportRead<ReportFileDto>(read,access.canView);
  const loading = useDelayedFlag(access.loading || (access.canView && !q.data && !q.error));
  if (access.error && !access.canView && !accessLost(access.error)) return <ErrorState title="Couldn’t load report access" cause={errorText(access.error)} onRetry={access.retry} />;
  if (!access.loading && !access.canView) return <Notice tone="warn">You no longer have access to this file.</Notice>;
  if (q.error && (!q.data || accessLost(q.error))) return <ErrorState title="Couldn’t open report file" cause={errorText(q.error)} onRetry={() => void q.refetch()} />;
  if (!q.data || loading) return <LoadingShape sections={REPORT_DETAIL_SHAPE} shown={loading} />;
  const f = q.data;
  if (f.masking === "full" && !access.canFull) return <Notice tone="warn">You no longer have access to this file.</Notice>;
  const details = [
    ["Filename",f.filename],["Format",f.format.toUpperCase()],["Scope",f.sample ? "Sample" : "Report"],["Masking",f.masking === "full" ? "Full data" : "Masked"],
    ["Template version",String(f.version)],["Revision",String(f.revision)],["Requested",formatDateTime(Date.parse(f.createdAt))],
    ["Expires",formatDateTime(Date.parse(f.expiresAt))],["Records scanned",formatNumber(f.scanned)],["Detail rows",formatNumber(f.detailRows)],
    ["File size",formatBytes(f.bytes)],["Checksum (SHA-256)",f.checksum ?? "Pending"],
  ];
  return <div className="grid min-w-0 gap-section">
    {(q.error || access.error) && <Notice tone="warn" live>{errorText(q.error ?? access.error)} Showing the last loaded details.</Notice>}
    <PageHeader title={f.name} description={f.readConsistency} status={<StatusChip {...fileStates[f.state]} />}
      actions={f.state === "ready" && access.canDownload && (f.masking !== "full" || access.canFull) ? <Button asChild><a download href={`${read.path}/download`}>Download file</a></Button> : undefined}
      more={[{ label: "Report files", href: reportHref(space) }, { label: "Refresh status", busy: q.isFetching, onSelect: () => void q.refetch() }]} />
    {f.error && <Notice tone="error">{f.error}</Notice>}
    <Panel title="File details"><dl className="grid min-w-0 gap-list sm:grid-cols-2">
      {details.map(([k,v]) => <div key={k} className="grid min-w-0 gap-1"><dt className="text-caption text-fg-2">{k}</dt><dd className="wrap-anywhere text-body-sm">{v}</dd></div>)}
    </dl></Panel>
    {access.canDeliver && <SendsPanel key={f.id} space={space} file={f} />}
  </div>;
}
