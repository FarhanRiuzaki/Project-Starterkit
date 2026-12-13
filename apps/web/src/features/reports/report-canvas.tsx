import type { ReportDatasetDto, ReportPreviewDto, ReportSpec } from "@starterkit/shared/contracts/reports";
import { REPORT_LIMITS } from "@starterkit/shared/reports";
import { sectionOn, type ReportTextSection } from "@starterkit/shared/report-spec";
import { DropZone, Notice, SwitchRow } from "@starterkit/ui/ds";
import { cn } from "@starterkit/ui/lib/cn";
import { Button } from "@starterkit/ui/ui/button";
import { Icon } from "@starterkit/ui/ui/icon";
import { CloseIcon } from "@starterkit/ui/ui/icons";
import { Select } from "@starterkit/ui/ui/select";
import { useReportDrop } from "./report-drag";
import { PreviewTable, TextPreview } from "./preview-panel";
import { RowsBar } from "./rows-bar";
import { SectionControls } from "./section-controls";
import { columnForField, setGroups, type ReportColumn } from "./spec-model";

type Props = {
  spec: ReportSpec; dataset: ReportDatasetDto; readOnly: boolean; selected: string | null;
  select: (id: string | null) => void; selectSection: (section: ReportTextSection) => void; selectedSection: ReportTextSection | null;
  add: (column: ReportColumn) => void; edit: (next: ReportSpec) => void;
  preview: { result: ReportPreviewDto | null; error: string; stale: boolean; busy: boolean };
};

export function ReportCanvas({ spec, dataset, readOnly, selected, select, selectedSection, selectSection, add, edit, preview }: Props) {
  const { setNodeRef: groupRef, isOver: overGroup } = useReportDrop("group", readOnly);
  const available = dataset.fields.filter(f => !spec.groups.includes(f.key));
  const { result } = preview;
  const sampleType = spec.totals.summaryOnly ? "Summary" : `${result?.rows.length ?? 0} detail ${result?.rows.length === 1 ? "row" : "rows"}`;
  const format = spec.output.format;
  const band = (key: ReportTextSection, label: string) => {
    if (!sectionOn(spec, key)) return null;
    const rendered = result?.lines.filter(line => (line.kind === "header" || line.kind === "footer") && line.label === key);
    const text = rendered?.map(line => line.cells.join(" ")).join("\n") || spec.sections[key];
    const headerRows = key === "header" ? result?.lines.filter(line => line.kind === "header" && line.label === "headerRow") : undefined;
    const stamp = key === "footer" ? result?.lines.find(line => line.kind === "footer" && line.label === "stamp")?.cells[0] : undefined;
    const numbered = key === "footer" && format === "pdf" && spec.footerOptions?.pageNumbers;
    const hasExtras = Boolean(headerRows?.length || stamp || numbered);
    if (readOnly && !text && !hasExtras) return null;
    const content = <>
      <span className="block text-caption text-fg-3">{label}</span>
      {(text || !hasExtras) && <span className={key === "title" ? "text-heading-sm font-semibold" : "text-body-sm"}>{text || `Add ${label.toLowerCase()}`}</span>}
      {!!headerRows?.length && <span className="grid gap-1 sm:grid-cols-2">{headerRows.map((row, i) =>
        <span key={i} className="break-words text-body-sm"><span className="text-fg-3">{row.cells[0]} </span>{row.cells[1]}</span>)}</span>}
      {(stamp || numbered) && <span className="mt-1 flex items-center justify-between gap-2 text-caption">
        {stamp && <span className="rounded-sm border border-line px-1.5">{stamp}</span>}{numbered && <span>Page 1</span>}
      </span>}
    </>;
    if (readOnly) return <div role="group" aria-label={label} className="min-w-0 px-3 py-2 whitespace-pre-wrap">{content}</div>;
    return <button type="button" aria-label={`Edit ${label}`} onClick={() => selectSection(key)} aria-pressed={selectedSection === key}
      className={cn("w-full min-w-0 rounded-ctl border border-dashed border-line px-3 py-2 text-left whitespace-pre-wrap focus-visible:outline-edit-ink", selectedSection === key && "border-solid border-edit-ink bg-edit-soft")}>{content}</button>;
  };
  return <div className="grid min-w-0 grid-cols-1 gap-list">
    {!readOnly && <SectionControls {...{ spec, edit, readOnly }} onSelectSection={selectSection} />}
    <RowsBar {...{ spec, edit, readOnly }} fields={dataset.fields} />
    <section aria-label="Sample preview" className="grid min-w-0 grid-cols-1 gap-list">
      {preview.error && <Notice tone="error" live>{preview.error}</Notice>}
      {result?.problems.length ? <Notice tone="error" live lines={result.problems.map((p,i) => ({ key: String(i), text: `${p.path} · ${p.message}` }))} /> : null}
      <div className="flex flex-wrap items-center gap-2">
        <span className="grow text-body-sm text-fg-2" aria-live="polite">{preview.busy ? "Updating sample…" : preview.stale && result ? "Design changed. Showing the last sample." :
          result ? `${sampleType} from ${result.scanned} ${result.scanned === 1 ? "record" : "records"} scanned. Totals apply to the sample.` : "Sample preview"}</span>
        {!readOnly && <Button size="sm" variant="ghost" onClick={() => select(null)} aria-pressed={!selected && !selectedSection}>Report settings</Button>}
      </div>
      <div className={cn("grid min-w-0 grid-cols-1 gap-list", format === "pdf" && "rounded-sm border border-line-strong bg-card p-card shadow-xs md:p-6")}>
        {band("title", "Title")}{band("header", "Header block")}
        {(!readOnly || spec.groups.length > 0) && <DropZone ref={groupRef} label="Group by" active={overGroup}>
          {spec.groups.map(key => {
            const label = dataset.fields.find(f => f.key === key)?.label ?? key;
            return <span key={key} className="inline-flex items-center gap-1 rounded-full border border-line bg-inset px-2 text-body-sm">{label}
              {!readOnly && <Button type="button" size="icon-sm" variant="remove" aria-label={`Stop grouping by ${label}`} onClick={() => edit(setGroups(spec, spec.groups.filter(g => g !== key)))}><Icon icon={CloseIcon} /></Button>}
            </span>;
          })}
          {!readOnly && available.length > 0 && spec.groups.length < REPORT_LIMITS.groups && <Select aria-label="Group by a field" value=""
            className="w-full sm:ml-auto sm:w-44" onChange={e => edit(setGroups(spec, [...spec.groups, e.target.value]))}>
            <option value="">Drop or select a field</option>{available.map(f => <option key={f.key} value={f.key}>{f.label}</option>)}
          </Select>}
          {!readOnly && spec.groups.length > 0 && <SwitchRow label="Summary only" checked={spec.totals.summaryOnly}
            onChange={summaryOnly => edit({ ...spec, totals: { ...spec.totals, summaryOnly } })} />}
        </DropZone>}
        <PreviewTable {...{ spec, result, selected, select, readOnly }} fields={dataset.fields}
          addField={key => { const field = dataset.fields.find(f => f.key === key); if (field) add(columnForField(field)); }} />
        {!readOnly && spec.columns.length > 0 && !sectionOn(spec, "columnHeaders") &&
          <p className="text-caption text-fg-3">Column headers are hidden in the file. Select a heading here to edit its column.</p>}
        {format === "txt" && result && !preview.stale && !result.problems.length && <TextPreview {...{ spec, result }} />}
        {band("footer", "Footer")}
      </div>
    </section>
  </div>;
}
