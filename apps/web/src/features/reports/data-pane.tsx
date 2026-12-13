import { useReportFieldDrag } from "./report-drag";
import { useState, type ReactNode } from "react";
import { FieldList, TypeBadge } from "@starterkit/ui/ds";
import { Button } from "@starterkit/ui/ui/button";
import { Icon } from "@starterkit/ui/ui/icon";
import { AddIcon } from "@starterkit/ui/ui/icons";
import { REPORT_LIMITS } from "@starterkit/shared/reports";
import type { ReportDatasetDto, ReportSpec } from "@starterkit/shared/contracts/reports";
import { DatasetSource } from "./dataset-source";
import { columnForField, specialColumn, type ReportColumn } from "./spec-model";


const specials = [
  { kind: "formula", label: "Formula", type: "formula", add: "Add formula" },
  { kind: "text", label: "Fixed text", type: "text", add: "Add text" },
  { kind: "rownum", label: "Row number", type: "number", add: "Add row number" },
] as const;

function DraggableField({ id, label, special, disabled, children }: { id: string; label: string; special?: (typeof specials)[number]["kind"]; disabled: boolean; children: ReactNode }) {
  const { setNodeRef, attributes, listeners, isDragging } = useReportFieldDrag(id, label, disabled, special);
  return <div ref={setNodeRef}
    {...attributes} {...listeners} role="group" tabIndex={disabled ? -1 : 0} aria-label={label}
    aria-roledescription="draggable field" className={isDragging ? "opacity-40" : "rounded-sm cursor-grab active:cursor-grabbing"}>
    {children}
  </div>;
}

export function DataPane({ dataset, spec, add, disabled = false }: {
  dataset: ReportDatasetDto; spec: ReportSpec; add: (col: ReportColumn) => void; disabled?: boolean;
}) {
  const [query, setQuery] = useState("");
  const atLimit = spec.columns.length >= REPORT_LIMITS.columns;
  function addField(ref: string) {
    const field = dataset.fields.find(f => f.key === ref);
    if (field && !atLimit && !disabled) add(columnForField(field));
  }
  return <div className="grid min-w-0 grid-cols-1 gap-list">
    <DatasetSource dataset={dataset} />
    <fieldset disabled={disabled || atLimit} className="min-w-0">
      <FieldList query={query} onQuery={setQuery} onAdd={addField}
        groups={[{ label: dataset.label, fields: dataset.fields.map(f => ({ ref: f.key, label: f.label, type: f.type === "boolean" ? "status" : f.type,
          used: spec.columns.some(c => c.content.kind === "field" && c.content.ref === f.key), customer: f.sensitive })) }]}
        wrap={(f, row) => <DraggableField id={f.ref} label={f.label} disabled={disabled}>{row}</DraggableField>} />
    </fieldset>
    <section className="grid min-w-0 grid-cols-1 gap-0.5">
      <h3 className="mt-2 px-1 text-caption font-semibold tracking-wide text-fg-3 uppercase">Build your own</h3>
      {specials.map(s => <DraggableField key={s.kind} id={s.kind} label={s.label} special={s.kind} disabled={disabled || atLimit}>
        <div className="group flex min-h-8 items-center gap-2 rounded-sm border border-transparent px-2 py-1 hover:border-line hover:bg-inset">
          <TypeBadge type={s.type} /><span className="min-w-0 flex-1 text-body-sm">{s.label}</span>
          <Button type="button" size="icon-sm" variant="create" aria-label={s.add} disabled={disabled || atLimit} onClick={() => add(specialColumn(s.kind))}><Icon icon={AddIcon} className="size-3.5" /></Button>
        </div>
      </DraggableField>)}
    </section>
  </div>;
}
