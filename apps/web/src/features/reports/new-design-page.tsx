"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import type { ReportTemplateDetail } from "@starterkit/shared/contracts/reports";
import { Checkbox, Field, FormFooter, Notice, Panel } from "@starterkit/ui/ds";
import { Button } from "@starterkit/ui/ui/button";
import { Icon } from "@starterkit/ui/ui/icon";
import { AddIcon } from "@starterkit/ui/ui/icons";
import { Input } from "@starterkit/ui/ui/input";
import { Select } from "@starterkit/ui/ui/select";
import { PageHeader } from "@/components/shell/page-header";
import { api, errorText } from "@/lib/client/api";
import { REPORTS_KEY, reportTemplates } from "@/lib/shared/queries";
import { DatasetSource } from "./dataset-source";
import { reportHref, useDatasets, useReportAccess } from "./use-reports";

export function NewDesignPage({ space }: { space: string }) {
  const access = useReportAccess(space);
  const datasets = useDatasets(space, access.canEdit && access.canView);
  const router = useRouter();
  const client = useQueryClient();
  const [name, setName] = useState("");
  const [dataset, setDataset] = useState("");
  const [includeFields, setIncludeFields] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const options = datasets.data?.items ?? [];
  const selected = dataset ? options.find(d => JSON.stringify([d.key, d.version]) === dataset) : options.length === 1 ? options[0] : undefined;
  const list = reportHref(space) + "/templates";
  async function create() {
    if (!selected || !name.trim() || busy || !access.canEdit || !access.canView) return;
    const origin = window.location.pathname;
    setBusy(true);
    setError("");
    try {
      const t = await api<ReportTemplateDetail>(reportTemplates(space).path, { method: "POST",
        body: JSON.stringify({ name: name.trim(), dataset: { key: selected.key, version: selected.version }, initialColumns: includeFields ? "dataset" : "empty" }) });
      void client.invalidateQueries({ queryKey: REPORTS_KEY });
      if (window.location.pathname === origin) router.replace(list + "/" + t.id + "/versions/" + t.versions[0]!.id);
    } catch (e) { setError(errorText(e)); setBusy(false); }
  }
  return <form className="grid min-w-0 gap-section" onSubmit={e => { e.preventDefault(); void create(); }}>
    <PageHeader title="New report design" trail={[{ label: "Report designs", href: list }]}
      description="Choose a dataset and name your report. Then drag fields into the design." />
    <Panel title="Report" bodyClassName="grid min-w-0 gap-4 md:grid-cols-2">
      <Field id="report-dataset" label="Dataset" required>
        <Select id="report-dataset" required disabled={busy || !options.length} value={selected ? JSON.stringify([selected.key, selected.version]) : ""} onChange={e => setDataset(e.target.value)}>
          <option value="">Select a dataset</option>
          {options.map(d => <option key={JSON.stringify([d.key, d.version])} value={JSON.stringify([d.key, d.version])}>{d.module} / {d.label} (v{d.version})</option>)}
        </Select>
      </Field>
      <Field id="report-name" label="Name" required>
        <Input id="report-name" required maxLength={160} disabled={busy} autoComplete="off" value={name} onChange={e => setName(e.target.value)} />
      </Field>
      {selected && <div className="md:col-span-2"><DatasetSource dataset={selected} /></div>}
      {selected && <Checkbox checked={includeFields} onToggle={() => setIncludeFields(!includeFields)} readOnly={busy} label="Start with dataset columns" />}
      {datasets.data && !options.length && <Notice>No datasets are available to you in this space.</Notice>}
      {!access.loading && (!access.canEdit || !access.canView) && <Notice tone="warn">You need report editing access in an active space to create a design.</Notice>}
      {(error || datasets.error || access.error) && <Notice live tone="error">{error || errorText(datasets.error ?? access.error)}</Notice>}
    </Panel>
    <FormFooter primary={<Button type="submit" variant="create-solid" pending={busy} disabled={!selected || !name.trim() || !access.canEdit || !access.canView}>
      <Icon icon={AddIcon} />Create and design</Button>} cancel={<Button variant="ghost" asChild><Link href={list}>Cancel</Link></Button>} />
  </form>;
}
