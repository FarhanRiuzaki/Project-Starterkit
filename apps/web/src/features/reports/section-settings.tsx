import { useRef } from "react";
import type { DataField } from "@starterkit/shared/data-fields";
import type { ReportHeaderRow } from "@starterkit/shared/contracts/reports";
import { REPORT_LIMITS } from "@starterkit/shared/reports";
import type { ReportSpec, ReportTextSection } from "@starterkit/shared/report-spec";
import { ActionMenu, SwitchRow } from "@starterkit/ui/ds";
import { Button } from "@starterkit/ui/ui/button";
import { Choice, TextField } from "./controls";

type Props = {
  spec: ReportSpec; section: ReportTextSection; fields: readonly DataField[];
  edit: (next: ReportSpec, key?: string) => void;
};

export function SectionSettings({ spec, section, fields, edit }: Props) {
  const rows = spec.headerRows ?? [];
  const addLine = useRef<HTMLButtonElement>(null);
  const setRows = (headerRows: ReportHeaderRow[], key?: string) => edit({ ...spec, headerRows }, key);
  const update = (index: number, row: ReportHeaderRow, key?: string) =>
    setRows(rows.map((old, i) => i === index ? row : old), key);
  return <div className="grid min-w-0 gap-list">
    <TextField label={`Report ${section}`} maxLength={1000} value={spec.sections[section]}
      onChange={value => edit({ ...spec, sections: { ...spec.sections, [section]: value } }, section)} />
    {section === "header" && <>
      {rows.map((row, index) => {
        const prefix = `Line ${index + 1}`;
        const numeric = fields.filter(field => field.type === "number");
        const sources = row.value.kind === "sum" ? numeric : fields;
        return <fieldset key={index} className="grid min-w-0 gap-2 rounded-ctl border border-line p-2">
          <legend className="px-1 text-caption text-fg-3">{prefix}</legend>
          <TextField label={prefix + " label"} maxLength={160} value={row.label} onChange={label => update(index, { ...row, label }, `header.label.${index}`)} />
          <Choice<ReportHeaderRow["value"]["kind"]> label={prefix + " value"} value={row.value.kind} options={[
            ["text", "Fixed text"], ...(fields.length ? [["field", "A field of the first row"] as const] : []),
            ["count", "Number of rows"], ...(numeric.length ? [["sum", "Sum of a field"] as const] : []),
          ]} onChange={kind => {
            const value: ReportHeaderRow["value"] = kind === "text" ? { kind, text: "" } : kind === "count" ? { kind }
              : { kind, ref: (kind === "sum" ? numeric : fields)[0]!.key };
            update(index, { ...row, value });
          }} />
          {row.value.kind === "text" && <TextField label={prefix + " text"} maxLength={1000} value={row.value.text}
            onChange={text => update(index, { ...row, value: { kind: "text", text } }, `header.text.${index}`)} />}
          {(row.value.kind === "field" || row.value.kind === "sum") && <Choice label={prefix + " field"} value={row.value.ref}
            options={sources.map(field => [field.key, field.label])} onChange={ref => {
              if (row.value.kind === "field" || row.value.kind === "sum") update(index, { ...row, value: { ...row.value, ref } });
            }} />}
          <div className="justify-self-start"><ActionMenu label={`Actions for line ${index + 1}`} actions={[{
            id: "remove", label: "Remove line", destructive: true,
            onSelect: () => { setRows(rows.filter((_, i) => i !== index)); requestAnimationFrame(() => addLine.current?.focus()); },
          }]} /></div>
        </fieldset>;
      })}
      <Button ref={addLine} size="sm" variant="create" className="justify-self-start" disabled={rows.length >= REPORT_LIMITS.headerRows}
        onClick={() => setRows([...rows, { label: "", value: { kind: "text", text: "" } }])}>Add a line</Button>
    </>}
    {section === "footer" && <>
      <SwitchRow label="Generation stamp" description="Shows whether this is a sample or an active version and how its data is masked."
        checked={!!spec.footerOptions?.stamp} onChange={stamp => edit({ ...spec, footerOptions: { ...spec.footerOptions, stamp } })} />
      {spec.output.format === "pdf" && <SwitchRow label="Page numbers" description="Print the current page and total on each PDF page."
        checked={!!spec.footerOptions?.pageNumbers} onChange={pageNumbers => edit({ ...spec, footerOptions: { ...spec.footerOptions, pageNumbers } })} />}
    </>}
  </div>;
}
