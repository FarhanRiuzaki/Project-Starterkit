import { useRef } from "react";
import { ActionMenu, InspectorSection, SwitchRow } from "@starterkit/ui/ds";
import { Button } from "@starterkit/ui/ui/button";
import type { ReportDatasetDto, ReportSpec } from "@starterkit/shared/contracts/reports";
import { sectionOn } from "@starterkit/shared/report-spec";
import { Choice, TextField } from "./controls";
import { setGroups, setSection } from "./spec-model";

type Props = { spec: ReportSpec; fields: ReportDatasetDto["fields"]; canFull: boolean; edit: (spec: ReportSpec, key?: string) => void };
export function DocumentSettings({ spec, fields, canFull, edit }: Props) {
  const groupButton = useRef<HTMLButtonElement>(null);
  const { output } = spec;
  const update = (patch: Partial<typeof output>, key?: string) => edit({ ...spec, output: { ...output, ...patch } }, key);
  const labels = fields.map(f => [f.key, f.label] as const);
  return <div className="grid min-w-0 gap-list">
    <InspectorSection title="File settings">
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
        <SwitchRow key={key} label={label} checked={spec.totals[key] && (key === "summaryOnly" || sectionOn(spec, "totals"))} onChange={value => {
          const totals = { ...spec.totals, [key]: value };
          edit(key === "summaryOnly" ? { ...spec, totals } : { ...spec, totals,
            sectionVisibility: { ...spec.sectionVisibility, totals: totals.grandTotal || totals.subtotals } });
        }} />)}
    </InspectorSection>
  </div>;
}
