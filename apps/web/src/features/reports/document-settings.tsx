import { useRef } from "react";
import { ActionMenu, InspectorSection, SwitchRow } from "@starterkit/ui/ds";
import { Button } from "@starterkit/ui/ui/button";
import type { ReportDatasetDto, ReportSpec } from "@starterkit/shared/contracts/reports";
import { REPORT_FILTERS, REPORT_FORMATS } from "@starterkit/shared/reports";
import { Choice, TextField } from "./controls";
import { setGroups, setOutputFormat, setSection } from "./spec-model";

type Props = { spec: ReportSpec; fields: ReportDatasetDto["fields"]; canFull: boolean; edit: (spec: ReportSpec, key?: string) => void };
const ops = { is: "Is", is_not: "Is not", any_of: "Any of", contains: "Contains", empty: "Is empty", not_empty: "Is present", gt: "Greater than", lt: "Less than" };

export function DocumentSettings({ spec, fields, canFull, edit }: Props) {
  const groupButton = useRef<HTMLButtonElement>(null);
  const filterButton = useRef<HTMLButtonElement>(null);
  const { output } = spec;
  const update = (patch: Partial<typeof output>, key?: string) => edit({ ...spec, output: { ...output, ...patch } }, key);
  const labels = fields.map(f => [f.key, f.label] as const);
  function filter(index: number, patch: Partial<ReportSpec["filters"][number]>, key?: string) {
    edit({ ...spec, filters: spec.filters.map((f, i) => i === index ? { ...f, ...patch } : f) }, key);
  }
  return <div className="grid min-w-0 gap-list">
    <InspectorSection title="File settings">
      <Choice label="File format" value={output.format} options={REPORT_FORMATS.map(f => [f, f.toUpperCase()])} onChange={f => edit(setOutputFormat(spec, f))} />
      <TextField label="Filename" value={output.filename} maxLength={160} note="Tokens include {name}, {date} and {param.key}." onChange={filename => update({ filename }, "filename")} />
      <Choice label="Data masking" value={output.masking} options={canFull || output.masking === "full" ? [["masked","Masked"],["full","Full data"]] : [["masked","Masked"]]}
        onChange={masking => update({ masking })} />
      {output.format === "csv" && <>
        <Choice label="Delimiter" value={output.delimiter} options={[[",","Comma"],[";","Semicolon"],["|","Pipe"],["\t","Tab"]]} onChange={delimiter => update({ delimiter })} />
        <Choice label="Quotes" value={output.quote} options={[["minimal","When needed"],["always","Always"]]} onChange={quote => update({ quote })} />
      </>}
      {(output.format === "csv" || output.format === "txt") && <>
        <Choice label="Encoding" value={output.encoding} options={[["utf-8","UTF-8"],["utf-8-bom","UTF-8 with BOM"]]} onChange={encoding => update({ encoding })} />
        <Choice label="Line endings" value={output.lineEnding} options={[["lf","LF"],["crlf","CRLF"]]} onChange={lineEnding => update({ lineEnding })} />
      </>}
      {output.format === "txt" && <TextField label="Column separator" maxLength={8} value={output.textSeparator} onChange={textSeparator => update({ textSeparator }, "separator")} />}
    </InspectorSection>
    <InspectorSection title="Sections">
      {(["title","header","footer"] as const).map(k => <TextField key={k} label={`Report ${k}`} maxLength={1000} value={spec.sections[k]} onChange={v => edit(setSection(spec,k,v), k)} />)}
    </InspectorSection>
    <InspectorSection title="Groups and totals">
      {spec.groups.map((key, i) => <div key={key} className="grid gap-2">
        <Choice label={`Group ${i + 1}`} value={key} options={labels.filter(([k]) => k === key || !spec.groups.includes(k))}
          onChange={v => edit(setGroups(spec, spec.groups.map((g, n) => n === i ? v : g)))} />
        <ActionMenu label={`Actions for group ${i + 1}`} actions={[{ id: "remove", label: "Remove group", destructive: true, onSelect: () => { edit(setGroups(spec, spec.groups.filter(g => g !== key))); requestAnimationFrame(() => groupButton.current?.focus()); } }]} />
      </div>)}
      {spec.groups.length < 3 && fields.some(f => !spec.groups.includes(f.key)) && <Button ref={groupButton} variant="create" onClick={() => edit(setGroups(spec, [...spec.groups, fields.find(f => !spec.groups.includes(f.key))!.key]))}>Add group</Button>}
      {([["subtotals","Subtotals"],["grandTotal","Grand total"],["summaryOnly","Summary only"]] as const).map(([key,label]) =>
        <SwitchRow key={key} label={label} checked={spec.totals[key]} onChange={value => edit({ ...spec, totals: { ...spec.totals, [key]: value } })} />)}
    </InspectorSection>
    <InspectorSection title="Filters">
      {spec.filters.map((f, i) => <div key={i} className="grid gap-list border-b border-line pb-card">
        <Choice label={`Filter ${i + 1} field`} value={f.field} options={labels} onChange={field => filter(i, { field })} />
        <Choice label={`Filter ${i + 1} operator`} value={f.op} options={REPORT_FILTERS.map(op => [op,ops[op]])}
          onChange={op => filter(i, { op, values: ["empty","not_empty"].includes(op) ? [] : f.values.slice(0,1) })} />
        {!["empty","not_empty"].includes(f.op) && <TextField label={`Filter ${i + 1} value`} value={f.values.join(",")}
          note={f.op === "any_of" ? "Separate values with commas." : undefined} onChange={raw => {
            const values = f.op === "any_of" ? raw.split(",") : [raw];
            const type = fields.find(d => d.key === f.field)?.type;
            filter(i, { values: values.map(v => type === "boolean" && (v === "true" || v === "false") ? v === "true" : v) }, `filter-${i}`);
          }} />}
        <ActionMenu label={`Actions for filter ${i + 1}`} actions={[{ id: "remove", label: "Remove filter", destructive: true,
          onSelect: () => { edit({ ...spec, filters: spec.filters.filter((_, n) => n !== i) }); requestAnimationFrame(() => filterButton.current?.focus()); } }]} />
      </div>)}
      <Button ref={filterButton} variant="create" disabled={!fields.length || spec.filters.length >= 100} onClick={() => edit({ ...spec, filters: [...spec.filters, { field: fields[0]!.key, op: "is", values: [""] }] })}>Add filter</Button>
    </InspectorSection>
  </div>;
}
