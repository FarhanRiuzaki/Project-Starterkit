import { DatasetSource } from "./dataset-source";
import { useState } from "react";
import { FieldList } from "@starterkit/ui/ds";
import { Button } from "@starterkit/ui/ui/button";
import { DEFAULT_COLUMN_FORMATS } from "@starterkit/ui/lib/column-format";
import type { ReportDatasetDto, ReportSpec } from "@starterkit/shared/contracts/reports";
import type { ReportColumn } from "./spec-model";

export function DataPane({ dataset, spec, add }: { dataset: ReportDatasetDto; spec: ReportSpec; add: (col: ReportColumn) => void }) {
  const [query, setQuery] = useState("");
  function insert(content: ReportColumn["content"], header: string, format = DEFAULT_COLUMN_FORMATS.text as ReportColumn["format"]) {
    add({ id: crypto.randomUUID(), header, content, format, layout: { width: 20, align: "left" }, total: "none" });
  }
  function addField(ref: string) {
    const field = dataset.fields.find(f => f.key === ref)!;
    insert({ kind: "field", ref, fallback: "" }, field.label, DEFAULT_COLUMN_FORMATS[field.type === "boolean" ? "text" : field.type]);
  }
  return <fieldset disabled={spec.columns.length >= 100} className="grid min-w-0 gap-list">
    <DatasetSource dataset={dataset} />
    <FieldList query={query} onQuery={setQuery} onAdd={addField}
      groups={[{ label: dataset.label, fields: dataset.fields.map(f => ({ ref: f.key, label: f.label, type: f.type === "boolean" ? "status" : f.type,
        used: spec.columns.some(c => c.content.kind === "field" && c.content.ref === f.key), customer: f.sensitive })) }]}
      wrap={(f, row) => <div draggable onDragStart={e => e.dataTransfer.setData("application/x-report-field", f.ref)}>{row}</div>} />
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="create" onClick={() => insert({ kind: "formula", expression: "" }, "Formula")}>Add formula</Button>
      <Button size="sm" variant="create" onClick={() => insert({ kind: "text", value: "" }, "Text")}>Add text</Button>
      <Button size="sm" variant="create" onClick={() => insert({ kind: "rownum" }, "Row number", DEFAULT_COLUMN_FORMATS.number)}>Add row number</Button>
    </div>
  </fieldset>;
}
