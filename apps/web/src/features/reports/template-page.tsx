"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { ErrorState, Notice, Panel, StatusChip } from "@starterkit/ui/ds";
import { LoadingShape } from "@/components/route-skeleton";
import { useDelayedFlag } from "@starterkit/ui/motion";
import { REPORT_DETAIL_SHAPE } from "./shapes";
import { ArrowRightIcon } from "@starterkit/ui/ui/icons";
import { Icon } from "@starterkit/ui/ui/icon";
import { Button } from "@starterkit/ui/ui/button";
import type { ReportTemplateDetail, ReportVersionDto } from "@starterkit/shared/contracts/reports";
import { PageHeader } from "@/components/shell/page-header";
import { api, errorText } from "@/lib/client/api";
import { statusChip } from "@/lib/shared/categories";
import { REPORTS_KEY, reportTemplate } from "@/lib/shared/queries";
import { accessLost, reportHref, useReportAccess, useReportRead } from "./use-reports";

export function TemplatePage({ space, id }: { space: string; id: string }) {
  const access = useReportAccess(space);
  const read = reportTemplate(space,id);
  const q = useReportRead<ReportTemplateDetail>(read,access.canView);
  const client = useQueryClient();
  const router = useRouter();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const loading = useDelayedFlag(access.loading || (access.canView && !q.data && !q.error));
  if (access.error && !access.canView && !accessLost(access.error)) return <ErrorState title="Couldn’t load report access" cause={errorText(access.error)} onRetry={access.retry} />;
  if (!access.loading && !access.canView) return <Notice tone="warn">You no longer have access to this template.</Notice>;
  if (q.error && (!q.data || accessLost(q.error))) return <ErrorState title="Couldn’t open report template" cause={errorText(q.error)} onRetry={() => void q.refetch()} />;
  if (!q.data || loading) return <LoadingShape sections={REPORT_DETAIL_SHAPE} shown={loading} />;
  const t = q.data;
  const base = `${reportHref(space)}/templates/${id}/versions`;
  const draft = t.versions.find(v => v.status === "draft");
  async function createDraft() {
    setBusy(true); setError("");
    try { const draftPath = `${read.path}/draft`; const v = await api<ReportVersionDto>(draftPath,{ method: "POST" });
      void client.invalidateQueries({ queryKey: REPORTS_KEY }); router.push(`${base}/${v.id}`);
    } catch (e) { setError(errorText(e)); setBusy(false); }
  }
  async function archive() {
    await api(read.path,{ method: "PATCH",body: JSON.stringify({ archived: !t.archived }) });
    await client.invalidateQueries({ queryKey: REPORTS_KEY });
  }
  return <div className="grid min-w-0 gap-section">
    {(q.error || access.error) && <Notice tone="warn" live>{errorText(q.error ?? access.error)} Showing the last loaded details.</Notice>}
    <PageHeader title={t.name} description={t.dataset.key} actions={access.canEdit && !t.archived ? draft ? <Button variant="link" asChild><Link href={`${base}/${draft.id}`}>Open draft<Icon icon={ArrowRightIcon} /></Link></Button>
      : <Button variant="create" pending={busy} onClick={() => void createDraft()}>Create draft</Button> : undefined}
      more={access.canEdit ? [t.archived ? { label: "Restore template", onSelect: () => void archive().catch(e => setError(errorText(e))) }
        : { label: "Archive template", destructive: true, confirm: { title: "Archive template?", description: "New reports and drafts will be unavailable until this template is restored.", onConfirm: archive } }] : undefined} />
    {error && <Notice tone="error" live>{error}</Notice>}
    <Panel title="Versions" count={t.versions.length}><ul className="grid gap-list">{t.versions.map(v => <li key={v.id} className="flex flex-wrap items-center gap-3">
      <Button asChild variant="secondary"><Link href={`${base}/${v.id}`}>Version {v.version}</Link></Button>
      <StatusChip {...statusChip(v.status, v.status === "draft" ? "Draft" : v.status === "active" ? "Active" : "Retired")} />
      <span className="text-caption text-fg-2">Revision {v.revision}</span>
    </li>)}</ul></Panel>
  </div>;
}
