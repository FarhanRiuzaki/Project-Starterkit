import { useState } from "react";
import { REPORT_LIMITS } from "@starterkit/shared/reports";
import { Select } from "@starterkit/ui/ui/select";
import { DropZone, SortableList } from "@starterkit/ui/ds";
import { Button } from "@starterkit/ui/ui/button";
import type { ReportDatasetDto, ReportSpec } from "@starterkit/shared/contracts/reports";
import { defaultReportSpec } from "@starterkit/shared/report-spec";
import type { ReportColumn } from "./spec-model";

export function ReportCanvas({ spec, selected, select, reorder, add, dataset, readOnly, group }: {
  spec: ReportSpec; selected: string | null; select: (id: string | null) => void; reorder: (ids: string[]) => void;
  add: (c: ReportColumn) => void; dataset: ReportDatasetDto; readOnly: boolean; group: (key: string) => void;
}) {
  const [overGroup, setOverGroup] = useState(false);
  const available = dataset.fields.filter(f => !spec.groups.includes(f.key));
  const canGroup = !readOnly && spec.groups.length < REPORT_LIMITS.groups && available.length > 0;
  return <section aria-label="Report columns" className="grid min-w-0 content-start gap-list"
    onDragOver={e => { if (!readOnly && e.dataTransfer.types.includes("application/x-report-field")) e.preventDefault(); }}
    onDrop={e => {
      if (readOnly) return;
      const field = dataset.fields.find(f => f.key === e.dataTransfer.getData("application/x-report-field"));
      if (field) { e.preventDefault(); add({ ...defaultReportSpec({ ...dataset, fields: [field] }).columns[0]!, id: crypto.randomUUID() }); }
    }}>
    {(canGroup || spec.groups.length > 0) && <div
      onDragOver={e => {
        if (canGroup && e.dataTransfer.types.includes("application/x-report-field")) {
          e.preventDefault();
          setOverGroup(true);
        }
      }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOverGroup(false); }}
      onDrop={e => {
        e.preventDefault();
        e.stopPropagation();
        setOverGroup(false);
        const key = e.dataTransfer.getData("application/x-report-field");
        if (canGroup && available.some(field => field.key === key)) group(key);
      }}>
      <DropZone label="Group by" active={overGroup}>
        {spec.groups.length > 0 && <span>{spec.groups.map(key => dataset.fields.find(f => f.key === key)?.label ?? key).join(" → ")}</span>}
        {canGroup && <Select aria-label="Group by a field" value="" className="w-full sm:ml-auto sm:w-44" onChange={e => group(e.target.value)}>
          <option value="">Drop or select a field</option>
          {available.map(f => <option key={f.key} value={f.key}>{f.label}</option>)}
        </Select>}
      </DropZone>
    </div>}
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-label">Output columns</h2>
      {!readOnly && <Button size="sm" variant="secondary" onClick={() => select(null)} aria-pressed={selected === null}>Report settings</Button>}
    </div>
    {!spec.columns.length && <p className="text-body-sm text-fg-2">Add a field from Data to start your report.</p>}
    <SortableList items={spec.columns} getKey={c => c.id} disabled={readOnly} onReorder={reorder} renderItem={c => {
      const content = c.content;
      const source = content.kind === "field" ? `row.${content.ref}`
        : content.kind === "rownum" ? "Sequence" : content.kind === "text" ? "Literal text" : "CEL expression";
      const detail = <span className="grid min-w-0 gap-0.5 text-left"><span className="break-words font-medium">{c.header || "Untitled column"}</span>
        <span className="text-caption text-fg-2">{source}</span></span>;
      return readOnly ? detail : <Button variant={selected === c.id ? "secondary" : "ghost"} className="h-auto max-w-full justify-start whitespace-normal" aria-pressed={selected === c.id} onClick={() => select(c.id)}>{detail}</Button>;
    }} />
  </section>;
}
