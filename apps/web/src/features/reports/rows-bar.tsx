import { useRef, useState } from "react";
import type { ReportDatasetDto, ReportSpec } from "@starterkit/shared/contracts/reports";
import { REPORT_FILTERS } from "@starterkit/shared/reports";
import { ActionMenu } from "@starterkit/ui/ds";
import { Badge } from "@starterkit/ui/ui/badge";
import { Button } from "@starterkit/ui/ui/button";
import { Input } from "@starterkit/ui/ui/input";
import { Select } from "@starterkit/ui/ui/select";
import { Textarea } from "@starterkit/ui/ui/textarea";

type Filter = ReportSpec["filters"][number];
const words = { is: "is", is_not: "is not", any_of: "is any of", contains: "contains", empty: "is empty", not_empty: "is present", gt: "is greater than", lt: "is less than" };
const noValue = (op: Filter["op"]) => op === "empty" || op === "not_empty";

export function RowsBar({ spec, fields, edit, readOnly }: {
  spec: ReportSpec; fields: ReportDatasetDto["fields"]; edit: (next: ReportSpec) => void; readOnly: boolean;
}) {
  const [draft, setDraft] = useState<{ original?: Filter; field: string; op: Filter["op"]; text: string } | null>(null);
  const section = useRef<HTMLElement>(null);
  const fieldSelect = useRef<HTMLSelectElement>(null);
  const draftIndex = draft?.original ? spec.filters.indexOf(draft.original) : -1;
  if (draft?.original && draftIndex < 0) setDraft(null);
  const type = fields.find(f => f.key === draft?.field)?.type;
  const operators = REPORT_FILTERS.filter(op => op === "contains" ? type === "text" : op === "lt" || op === "gt" ? type === "number" || type === "date" : true);
  function open(filter?: Filter) {
    setDraft({ original: filter, field: filter?.field ?? fields[0]!.key, op: filter?.op ?? "is", text: filter?.values.join("\n") ?? "" });
    requestAnimationFrame(() => fieldSelect.current?.focus());
  }
  function close(index = draftIndex) {
    setDraft(null);
    requestAnimationFrame(() => {
      const button = section.current?.querySelector<HTMLButtonElement>(`[data-filter-index="${index}"]`) ?? section.current?.querySelector<HTMLButtonElement>("[data-add-filter]");
      (button ?? section.current)?.focus();
    });
  }
  function save() {
    if (!draft) return;
    const { original: previous, field, op, text } = draft;
    const index = previous ? draftIndex : spec.filters.length;
    const values = noValue(op) ? [] : previous?.field === field && previous.op === op && previous.values.join("\n") === text ? previous.values :
      (op === "any_of" ? text.split("\n") : [text]).map(v => type === "boolean" ? v === "true" : v);
    const filters = spec.filters.slice();
    filters[index] = { field, op, values };
    edit({ ...spec, filters });
    close(index);
  }
  return <section ref={section} tabIndex={-1} aria-label="Row filters" className="flex min-w-0 flex-wrap items-center gap-2">
    <span className="text-label">Rows</span>
    {!spec.filters.length && <span className="text-body-sm text-fg-3">All rows</span>}
    {spec.filters.map((filter, i) => {
      const label = [fields.find(f => f.key === filter.field)?.label ?? filter.field, words[filter.op], filter.values.join(", ")].join(" ").trim();
      return readOnly ? <Badge key={i} variant="soft" className="max-w-full"><span className="truncate">{label}</span></Badge> :
        <Button key={i} data-filter-index={i} variant="secondary" size="sm" className="max-w-full" onClick={() => open(filter)}><span className="truncate">{label}</span></Button>;
    })}
    {!readOnly && !draft && fields.length > 0 && spec.filters.length < 100 && <Button data-add-filter size="sm" variant="create" onClick={() => open()}>Add filter</Button>}
    {!readOnly && draft && <form className="flex w-full min-w-0 flex-wrap items-center gap-2 rounded-ctl border border-line bg-inset p-2" onSubmit={e => { e.preventDefault(); save(); }}
      onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); close(); } }}>
      <Select ref={fieldSelect} aria-label="Filter field" value={draft.field} onChange={e => setDraft({ ...draft, field: e.target.value, op: "is", text: "" })}>
        {fields.map(f => <option key={f.key} value={f.key}>{f.label}</option>)}
      </Select>
      <Select aria-label="Filter operator" value={draft.op} onChange={e => setDraft({ ...draft, op: e.target.value as Filter["op"] })}>
        {operators.map(op => <option key={op} value={op}>{words[op]}</option>)}
      </Select>
      {!noValue(draft.op) && (draft.op === "any_of" ? <Textarea aria-label="Filter values, one per line" placeholder="One value per line" value={draft.text} onChange={e => setDraft({ ...draft, text: e.target.value })} /> :
        type === "boolean" ? <Select aria-label="Filter value" value={draft.text} onChange={e => setDraft({ ...draft, text: e.target.value })} required>
          <option value="">Select a value</option><option>true</option><option>false</option></Select> :
        <Input aria-label="Filter value" placeholder="Value" value={draft.text} onChange={e => setDraft({ ...draft, text: e.target.value })} />)}
      <Button size="sm" type="submit" variant="secondary" disabled={draft.op === "any_of" && (!draft.text || draft.text.split("\n").length > 100 || (type === "boolean" && draft.text.split("\n").some(v => !["true","false"].includes(v))))}>Apply filter</Button>
      <Button type="button" size="sm" variant="ghost" onClick={() => close()}>Cancel</Button>
      {draft.original && <ActionMenu label="Filter actions" actions={[{ id: "remove", label: "Remove filter", destructive: true,
        onSelect: () => { edit({ ...spec, filters: spec.filters.filter(f => f !== draft.original) }); close(draftIndex); } }]} />}
    </form>}
  </section>;
}
