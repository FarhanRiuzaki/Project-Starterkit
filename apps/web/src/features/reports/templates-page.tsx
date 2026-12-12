"use client";

import { DatasetSource } from "./dataset-source";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ErrorState, ColumnsMenu, DataTable, FilterLayout, FilterSurface, Notice, Panel, Toolbar } from "@starterkit/ui/ds";
import { Button } from "@starterkit/ui/ui/button";
import { Icon } from "@starterkit/ui/ui/icon";
import { FileIcon, AddIcon } from "@starterkit/ui/ui/icons";
import type { ReportTemplateDetail, ReportTemplateDto } from "@starterkit/shared/contracts/reports";
import { PageHeader } from "@/components/shell/page-header";
import { SavedViewsMenu } from "@/components/saved-views-menu";
import { api, errorText, isAccessDenied } from "@/lib/client/api";
import { useTableQuery } from "@/lib/client/use-table-query";
import { reportTemplates } from "@/lib/shared/queries";
import { templateColumns, templateStates } from "./report-columns";
import { accessLost, reportHref, useDatasets, useReportAccess } from "./use-reports";
import { Choice, TextField } from "./controls";
import { ReportTabs } from "./report-tabs";

export function TemplatesPage({ space }: { space: string }) {
  const access = useReportAccess(space);
  const router = useRouter();
  const list = reportTemplates(space);
  const t = useTableQuery<ReportTemplateDto,{ q: string }>(list, access.canView);
  const d = useDatasets(space, access.canEdit);
  const [creating,setCreating] = useState(false);
  const [name,setName] = useState("");
  const [dataset,setDataset] = useState("");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const columns = templateColumns(space);
  const options = d.data?.items ?? [];
  const selected = dataset ? options.find(item => JSON.stringify([item.key,item.version]) === dataset) : options.length === 1 ? options[0] : undefined;
  if (access.error && !access.canView && !accessLost(access.error)) return <ErrorState title="Couldn’t load report access" cause={errorText(access.error)} onRetry={access.retry} />;
  if (!access.loading && (!access.canView || isAccessDenied(t.query.error))) return <Notice tone="warn">You no longer have access to these templates.</Notice>;
  async function create() {
    if (!selected || busy) return;
    setBusy(true); setError("");
    try {
      const value = await api<ReportTemplateDetail>(list.path, { method: "POST", body: JSON.stringify({ name, dataset: { key: selected.key, version: selected.version } }) });
      router.push(`${reportHref(space)}/templates/${value.id}/versions/${value.versions[0]!.id}`);
    } catch (e) { setError(errorText(e)); setBusy(false); }
  }
  return <div className="grid min-w-0 gap-section">
    <PageHeader title="Report templates" description="Design reports and manage their versions." actions={access.canEdit ? <Button variant="create-solid" onClick={() => setCreating(true)}><Icon icon={AddIcon} />New template</Button> : undefined} />
    <ReportTabs space={space} templates />
    {creating && access.canEdit && <Panel title="New template"><form className="grid gap-list" onSubmit={e => { e.preventDefault(); void create(); }}>
      <TextField label="Template name" maxLength={160} value={name} onChange={setName} />
      <Choice label="Dataset" value={selected ? JSON.stringify([selected.key,selected.version]) : ""} options={[["", "Select a dataset"], ...options.map(f => [JSON.stringify([f.key,f.version]),`${f.module} / ${f.label} (v${f.version})`] as const)]} onChange={setDataset} />
      {selected && <DatasetSource dataset={selected} />}
      {(error || d.error) && <Notice tone="error" live>{error || errorText(d.error)}</Notice>}
      <div className="flex flex-wrap gap-2"><Button type="submit" variant="create" pending={busy} disabled={!selected || !name.trim()}>Create draft</Button>
        <Button type="button" variant="secondary" onClick={() => setCreating(false)}>Cancel</Button></div>
    </form></Panel>}
    <FilterSurface>
      {t.staleError && <Notice tone="warn" live>{errorText(t.staleError)}</Notice>}
      <FilterLayout search={{ key: "q", label: "Search templates", placeholder: "Template name" }} busy={t.paging.busy} values={{ q: t.state.q }} defaults={{ q: "" }}
        fields={[{ key: "q", label: "Search" }]} onApply={(v,o) => t.set(v,o)} filters={() => null}>
        {({ summary }) => <Panel title="Templates" icon={FileIcon} count={t.count} flush legend={templateStates}
          toolbar={<Toolbar end={<><SavedViewsMenu /><ColumnsMenu columns={columns} hidden={t.hidden} onChange={t.setHidden} /></>}>{null}</Toolbar>}>
          {summary}<DataTable label="Report templates" columns={columns} hidden={t.hidden} rows={t.rows} rowKey={r => r.id} loading={t.loading}
            sort={t.sort} onSortChange={t.onSortChange} paging={t.paging}
            empty={{ icon: FileIcon, title: t.state.q ? "No matching templates" : "No templates yet", description: "Report templates appear here when a report editor creates one." }}
            error={t.loadError ? { title: "Couldn’t load templates", cause: errorText(t.loadError), onRetry: () => void t.query.refetch() } : null} />
        </Panel>}
      </FilterLayout>
    </FilterSurface>
  </div>;
}
