import { Fragment } from "react";
import type { ReportDatasetDto, ReportPreviewDto, ReportSpec } from "@starterkit/shared/contracts/reports";
import { sectionOn } from "@starterkit/shared/report-spec";
import { reportTextLines } from "@starterkit/shared/report-text-lines";
import { ScrollFade, TypeBadge } from "@starterkit/ui/ds";
import { cn } from "@starterkit/ui/lib/cn";
import { Select } from "@starterkit/ui/ui/select";
import { useReportColumnDrag, useReportDrop } from "./report-drag";
import type { ReportColumn } from "./spec-model";

type Fields = ReportDatasetDto["fields"];

function HeaderCell({ column, field, index, selected, select, readOnly, headings }: {
  column: ReportColumn; field?: Fields[number]; index: number; selected: boolean; select: () => void; readOnly: boolean; headings: boolean;
}) {
  const name = column.header || "No heading";
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, onKeyDown, placement, isDragging } = useReportColumnDrag(column.id, name, readOnly);
  const kind = column.content.kind;
  const source = kind === "field" ? field?.label : kind === "formula" ? "Formula" : kind === "rownum" ? "Row number" : "Fixed text";
  const type = kind === "field" ? field?.type ?? "text" : kind === "formula" ? "formula" : kind === "rownum" ? "number" : "text";
  if (readOnly && !headings) return <th scope="col" className="h-0 border-0 p-0"><span className="sr-only">{name}</span></th>;
  const label = <><span className="flex max-w-56 items-center gap-2"><TypeBadge type={type === "boolean" ? "status" : type} />
    <span className={cn("min-w-0 truncate", !headings && "text-fg-3 line-through")}>{name}</span></span>
    {source && source !== name && <span className="max-w-56 truncate text-caption font-normal text-fg-3">{source}</span>}</>;
  return <th scope="col" data-column-id={column.id} aria-label={name} ref={setNodeRef}
    className={cn("relative border-b border-line bg-inset p-0 text-left align-bottom font-medium", isDragging && "opacity-40")}>
    {placement && placement !== "replace" && <span aria-hidden="true" className={cn("absolute inset-y-1 z-10 w-0.5 rounded-full bg-edit-ink", placement === "before" ? "left-0" : "right-0")} />}
    {readOnly ? <span className="grid gap-0.5 px-2.5 py-2">{label}</span> :
      <button type="button" ref={setActivatorNodeRef} {...attributes} {...listeners} onKeyDown={onKeyDown} onClick={select}
        aria-label={`Column ${index + 1}: ${name}`} aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight Delete Backspace" aria-pressed={selected}
        className={cn("grid w-full min-w-24 cursor-grab touch-none gap-0.5 rounded-t-sm px-2.5 py-2 text-left outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-edit-ink active:cursor-grabbing",
          selected && "bg-edit-soft ring-2 ring-edit-ink ring-inset", placement === "replace" && "bg-edit-soft")}>{label}</button>}
  </th>;
}

export function PreviewTable({ spec, result, fields, selected, select, readOnly, addField }: {
  spec: ReportSpec; result: ReportPreviewDto | null; fields: Fields; selected: string | null;
  select: (id: string) => void; readOnly: boolean; addField: (key: string) => void;
}) {
  const { setNodeRef: endRef, isOver: overEnd } = useReportDrop("end", readOnly);
  const indexes = new Map(result?.columns.map((c, i) => [c.id, i]));
  const definitions = new Map(fields.map(f => [f.key, f]));
  const span = Math.max(1, spec.columns.length + Number(!readOnly));
  const totalWidth = spec.columns.reduce((sum, c) => sum + c.layout.width, 0);
  if (!spec.columns.length && readOnly) return <p className="text-body-sm text-fg-3">No output columns.</p>;
  if (!spec.columns.length) return <div ref={endRef} className={cn("grid min-w-0 justify-items-center gap-3 rounded-ctl border border-dashed border-line-strong px-3 py-6", overEnd && "bg-edit-soft")}>
    <p className="text-body-sm">Drag a field here to add your first column</p>
    <Select aria-label="Add a column" className="max-w-56" value="" onChange={e => addField(e.target.value)}>
      <option value="">Select a field</option>{fields.map(f => <option key={f.key} value={f.key}>{f.label}</option>)}
    </Select>
  </div>;
  return <ScrollFade focusable aria-label="Report columns and sample rows" className="rounded-ctl border border-line">
    <table className="w-full border-separate border-spacing-0 text-body-sm">
      <caption className="sr-only">Report columns and sample rows</caption>
      {spec.output.format !== "csv" && <colgroup>{spec.columns.map(c =>
        <col key={c.id} style={{ width: spec.output.format === "pdf" ? `${100 * c.layout.width / totalWidth}%` : `${c.layout.width}ch` }} />)}{!readOnly && <col />}</colgroup>}
      <thead><tr>{spec.columns.map((column, i) => <HeaderCell key={column.id} {...{ column, index: i, readOnly }}
        field={column.content.kind === "field" ? definitions.get(column.content.ref) : undefined}
        headings={sectionOn(spec, "columnHeaders")} selected={selected === column.id} select={() => select(column.id)} />)}
        {!readOnly && <th ref={endRef} className={cn("border-b border-line bg-inset p-2", overEnd && "bg-edit-soft")}>
          <Select aria-label="Add a column" value="" disabled={spec.columns.length >= 100} onChange={e => addField(e.target.value)}>
            <option value="">+ Add a column</option>{fields.map(f => <option key={f.key} value={f.key}>{f.label}</option>)}
          </Select>
        </th>}
      </tr></thead>
      <tbody>{result?.lines.map((line, i) => {
        if (line.kind === "header" || line.kind === "footer") return null;
        if (line.kind === "group") return <tr key={i}><td colSpan={span} className="border-b border-line bg-tray px-2.5 py-1.5 font-semibold">{line.cells.join(" ")}</td></tr>;
        const total = line.kind !== "detail";
        return <Fragment key={i}>{total && <tr><td colSpan={span} className="bg-inset px-2.5 py-1 text-label">{line.label}</td></tr>}
          <tr>{spec.columns.map(column => {
            const index = indexes.get(column.id);
            return <td key={column.id} onClick={readOnly ? undefined : () => select(column.id)}
              className={cn("border-b border-line px-2.5 py-1.5 whitespace-nowrap tabular-nums", total && "font-semibold",
                column.layout.align === "right" && "text-right", column.layout.align === "center" && "text-center",
                selected === column.id && "bg-row-selected", index !== undefined && line.marks?.[index] === "red" && "font-semibold text-down-ink",
                index !== undefined && line.marks?.[index] === "bold" && "font-semibold")}>{index === undefined ? "…" : line.cells[index]}</td>;
          })}{!readOnly && <td className="border-b border-line" />}</tr></Fragment>;
      })}
      {result && !result.problems.length && !result.lines.some(l => l.kind === "detail" || l.kind === "total" || l.kind === "subtotal") &&
        <tr><td colSpan={span} className="px-3 py-6 text-center text-fg-3">No matching rows in the sample.</td></tr>}
      </tbody>
    </table>
  </ScrollFade>;
}

export function TextPreview({ spec, result }: { spec: ReportSpec; result: ReportPreviewDto }) {
  const lines: string[] = [];
  let size = 0, width = 0, clipped = false;
  outer: for (const logical of result.lines) {
    for (const physical of reportTextLines(spec, logical)) {
      size += physical.length + 1;
      if (size > 64000 || lines.length >= 200) { clipped = true; break outer; }
      lines.push(physical);
      width = Math.max(width, [...physical].length);
    }
  }
  const ruler = Array.from({ length: width }, (_, i) => (i + 1) % 10 === 0 ? String(((i + 1) / 10) % 10) : (i + 1) % 5 === 0 ? "+" : "·").join("");
  return <div className="grid min-w-0 gap-1"><h3 className="text-label">The file, line by line</h3>
    <ScrollFade focusable aria-label="Fixed-width text preview" className="rounded-ctl border border-line bg-inset">
      <pre className="w-max px-3 py-2 font-mono text-mono leading-relaxed"><span aria-hidden="true" className="text-fg-3">{ruler}</span>{"\n"}{lines.join("\n")}</pre>
    </ScrollFade>{clipped && <p className="text-caption text-fg-3">Showing the start of the sample.</p>}
  </div>;
}
