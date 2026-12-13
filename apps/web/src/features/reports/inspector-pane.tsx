import { useId } from "react";
import { DEFAULT_COLUMN_FORMATS } from "@starterkit/ui/lib/column-format";
import { Textarea } from "@starterkit/ui/ui/textarea";
import { ActionMenu, ColumnFormatFields, Field, InspectorSection, Segmented, SwitchRow } from "@starterkit/ui/ds";
import type { ReportSpec } from "@starterkit/shared/report-spec";
import type { ReportDatasetDto } from "@starterkit/shared/contracts/reports";
import { Choice, TextField } from "./controls";
import type { ReportColumn } from "./spec-model";

export function InspectorPane({ column, format, fields, change, duplicate, remove, atLimit, problems, sample, moveLeft, moveRight }: {
  column: ReportColumn; format: ReportSpec["output"]["format"]; fields: ReportDatasetDto["fields"]; change: (c: ReportColumn, key?: string) => void;
  sample?: string; moveLeft?: () => void; moveRight?: () => void;
  duplicate: () => void; remove: () => void; atLimit: boolean; problems: Record<string,string>;
}) {
  const content = column.content;
  const currentField = content.kind === "field" ? fields.find(field => field.key === content.ref) : undefined;
  const expressionId = useId();
  const highlight = column.highlight;
  function changeKind(kind: ReportColumn["content"]["kind"]) {
    if (kind === content.kind) return;
    const field = fields[0];
    if (kind === "field" && !field) return;
    const next = kind === "field" ? { kind, ref: field!.key, fallback: "" } : kind === "formula" ? { kind, expression: "" } : kind === "text" ? { kind, value: "" } : { kind };
    const type = kind === "field" ? field!.type : kind === "rownum" ? "number" : "text";
    change({ ...column, content: next, format: DEFAULT_COLUMN_FORMATS[type === "boolean" ? "text" : type], total: "none" });
  }
  return <div className="grid min-w-0 gap-list">
    {sample !== undefined && <InspectorSection title="Sample value"><p className="break-words text-body-sm">{sample || "Empty"}</p></InspectorSection>}
    <InspectorSection title="Column">
      <TextField label="Column heading" error={problems.header} maxLength={160} value={column.header} onChange={header => change({ ...column, header }, "header")} />
      <Segmented label="What the column holds" value={content.kind} onChange={changeKind}
        options={[...(fields.length ? [{ value: "field" as const, label: "Field" }] : []), { value: "formula", label: "Formula" }, { value: "text", label: "Text" }, { value: "rownum", label: "Row no." }]} />
      {content.kind === "field" && <>
        <Choice label="Source field" value={content.ref} options={[
          ...(!currentField ? [[content.ref, `${content.ref} (unavailable)`] as const] : []),
          ...fields.map(f => [f.key, f.label] as const),
        ]} onChange={ref => {
          const field = fields.find(f => f.key === ref);
          if (!field) return;
          const type = field.type === "boolean" ? "text" : field.type;
          const changedType = currentField?.type !== field.type;
          change({ ...column, content: { ...content, ref }, header: column.header === currentField?.label ? field.label : column.header,
            format: changedType ? DEFAULT_COLUMN_FORMATS[type] : column.format,
            total: field.type === "number" || column.total === "count" ? column.total : "none" });
        }} />
        <TextField label="If empty" maxLength={1000} value={content.fallback} onChange={fallback => change({ ...column, content: { ...content, fallback } }, "fallback")} />
      </>}
      {content.kind === "formula" && <>
        <Field id={expressionId} label="Formula" error={problems["content.expression"]}>
          <Textarea id={expressionId} className="font-mono" rows={3} spellCheck={false} limit={2000} value={content.expression}
            onChange={e => change({ ...column, content: { ...content, expression: e.target.value } }, "expression")} />
        </Field>
        <Choice label="Insert a field" value="" options={[["","Choose a field"], ...fields.map(f => [f.key, f.label] as const)]}
          onChange={ref => { if (ref) change({ ...column, content: { ...content, expression: `${content.expression} row.${ref}`.trim() } }, "expression"); }} />
      </>}
      {content.kind === "text" && <TextField error={problems["content.value"]} label="Text value" maxLength={1000} value={content.value} onChange={value => change({ ...column, content: { ...content, value } }, "value")} />}
      <Choice label="Column total" value={column.total} options={[["none","None"],["count","Count"],["sum","Sum"],["avg","Average"],["min","Minimum"],["max","Maximum"]]} onChange={total => change({ ...column, total })} />
    </InspectorSection>
    <InspectorSection title="Display format"><ColumnFormatFields value={column.format} onChange={format => change({ ...column, format }, "format")} /></InspectorSection>
    <InspectorSection title="Highlight">
      <Choice label="Highlight when" value={highlight?.when ?? ""} options={[["","Never"],["negative","Negative"],["not_zero","Not zero"],["empty","Empty"],["equals","Equals"]]}
        onChange={when => change({ ...column, highlight: when ? { when, style: highlight?.style ?? "red" } : undefined })} />
      {highlight && <Choice label="Highlight style" value={highlight.style} options={[["red","Red"], ["bold","Bold"]]}
        onChange={style => change({ ...column, highlight: { ...highlight, style } })} />}
      {highlight?.when === "equals" && <TextField label="Highlight value" value={highlight.value ?? ""} maxLength={80}
        onChange={value => change({ ...column, highlight: { ...highlight, value } }, "highlight")} />}
    </InspectorSection>
    <InspectorSection title="Layout">
      {format === "csv" ? <p className="text-body-sm text-fg-3">CSV has no column width or alignment. Saved layout settings remain available for other formats.</p> : <>
      {format === "txt" && <SwitchRow label="Width follows the value" checked={!!column.layout.fit}
        onChange={fit => change({ ...column, layout: { ...column.layout, fit } })} />}
      {!(format === "txt" && column.layout.fit) && <>
      <Choice label="Alignment" value={column.layout.align} options={[["left","Left"],["center","Center"],["right","Right"]]} onChange={align => change({ ...column, layout: { ...column.layout, align } })} />
      <TextField label={format === "pdf" ? "Relative width" : format === "xlsx" ? "Spreadsheet width" : "Character width"}
        note={format === "pdf" ? "A share of the table width. A column with width 40 is twice as wide as one with width 20; text aligns within that share."
          : format === "xlsx" ? "Spreadsheet character units; the actual width depends on the font. Alignment applies within each cell."
          : "Characters per column. Text wraps and aligns within this fixed width."} value={String(column.layout.width)} onChange={value => {
        const width = Number(value);
        if (Number.isInteger(width) && width >= 1 && width <= 200) change({ ...column, layout: { ...column.layout, width } }, "width");
      }} />
      {format === "txt" && <Choice label="Fill with" value={column.layout.pad ?? " "} options={[[" ","Spaces"],["0","Zeros (numbers)"]]}
        onChange={pad => change({ ...column, layout: { ...column.layout, pad } })} />}
      </>}
      {format === "txt" && <TextField label="Header width (characters)" value={String(column.layout.headerWidth ?? "")} note="Empty uses the column width."
        onChange={value => { const width = Number(value); if (value === "" || (Number.isInteger(width) && width >= 1 && width <= 200)) change({ ...column, layout: { ...column.layout, headerWidth: value === "" ? undefined : width } }, "headerWidth"); }} />}
      </>}
    </InspectorSection>
    <ActionMenu label="Column actions" actions={[
      { id: "left", label: "Move column left", disabled: !moveLeft, onSelect: () => moveLeft?.() },
      { id: "right", label: "Move column right", disabled: !moveRight, onSelect: () => moveRight?.() },
      { id: "duplicate", label: "Duplicate column", disabled: atLimit, onSelect: duplicate },
      { id: "remove", label: "Remove column", destructive: true, onSelect: remove },
    ]} />
  </div>;
}
