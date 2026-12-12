import { ActionMenu, ColumnFormatFields, InspectorSection } from "@starterkit/ui/ds";
import type { ReportSpec } from "@starterkit/shared/report-spec";
import type { ReportDatasetDto } from "@starterkit/shared/contracts/reports";
import { Choice, TextField } from "./controls";
import type { ReportColumn } from "./spec-model";

export function InspectorPane({ column, format, fields, change, duplicate, remove, atLimit, problems }: {
  column: ReportColumn; format: ReportSpec["output"]["format"]; fields: ReportDatasetDto["fields"]; change: (c: ReportColumn, key?: string) => void;
  duplicate: () => void; remove: () => void; atLimit: boolean; problems: Record<string,string>;
}) {
  const content = column.content;
  return <div className="grid min-w-0 gap-list">
    <InspectorSection title="Column">
      <TextField label="Column heading" error={problems.header} maxLength={160} value={column.header} onChange={header => change({ ...column, header }, "header")} />
      {content.kind === "field" && <>
        <Choice label="Source field" value={content.ref} options={fields.map(f => [f.key, f.label])} onChange={ref => change({ ...column, content: { ...content, ref } })} />
        <TextField label="If empty" maxLength={1000} value={content.fallback} onChange={fallback => change({ ...column, content: { ...content, fallback } }, "fallback")} />
      </>}
      {content.kind === "formula" && <TextField label="Formula" error={problems["content.expression"]} maxLength={2000} value={content.expression}
        note={fields.map(f => `${f.label} (row.${f.key})`).join(" · ")} onChange={expression => change({ ...column, content: { ...content, expression } }, "expression")} />}
      {content.kind === "text" && <TextField error={problems["content.value"]} label="Text value" maxLength={1000} value={content.value} onChange={value => change({ ...column, content: { ...content, value } }, "value")} />}
      <Choice label="Column total" value={column.total} options={[["none","None"],["count","Count"],["sum","Sum"],["avg","Average"],["min","Minimum"],["max","Maximum"]]} onChange={total => change({ ...column, total })} />
    </InspectorSection>
    <InspectorSection title="Display format"><ColumnFormatFields value={column.format} onChange={format => change({ ...column, format }, "format")} /></InspectorSection>
    <InspectorSection title="Layout">
      {format === "csv" ? <p className="text-body-sm text-fg-3">CSV has no column width or alignment. Saved layout settings remain available for other formats.</p> : <>
      <Choice label="Alignment" value={column.layout.align} options={[["left","Left"],["center","Center"],["right","Right"]]} onChange={align => change({ ...column, layout: { ...column.layout, align } })} />
      <TextField label={format === "pdf" ? "Relative width" : format === "xlsx" ? "Spreadsheet width" : "Character width"}
        note={format === "pdf" ? "A share of the table width. A column with width 40 is twice as wide as one with width 20; text aligns within that share."
          : format === "xlsx" ? "Spreadsheet character units; the actual width depends on the font. Alignment applies within each cell."
          : "Characters per column. Text wraps and aligns within this fixed width."} value={String(column.layout.width)} onChange={value => {
        const width = Number(value);
        if (Number.isInteger(width) && width >= 1 && width <= 200) change({ ...column, layout: { ...column.layout, width } }, "width");
      }} />
      </>}
    </InspectorSection>
    <ActionMenu label="Column actions" actions={[
      { id: "duplicate", label: "Duplicate column", disabled: atLimit, onSelect: duplicate },
      { id: "remove", label: "Remove column", destructive: true, onSelect: remove },
    ]} />
  </div>;
}
