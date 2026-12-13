import { REPORT_SECTIONS, sectionOn, type ReportSectionKey, type ReportSpec, type ReportTextSection } from "@starterkit/shared/report-spec";
import { ToggleChips } from "@starterkit/ui/ds";
import { Button } from "@starterkit/ui/ui/button";

const labels: Record<ReportSectionKey, string> = {
  title: "Title", header: "Header block", columnHeaders: "Column headers", totals: "Totals", footer: "Footer",
};

export function SectionControls({ spec, edit, readOnly, onSelectSection }: {
  spec: ReportSpec; edit: (next: ReportSpec) => void; readOnly: boolean;
  onSelectSection?: (key: ReportTextSection) => void;
}) {
  function toggle(key: ReportSectionKey) {
    const on = !sectionOn(spec, key);
    const next = { ...spec, sectionVisibility: { ...spec.sectionVisibility, [key]: on } };
    if (on && key === "totals" && !spec.totals.grandTotal && !spec.totals.subtotals) {
      next.totals = { ...spec.totals, grandTotal: true };
    }
    edit(next);
    if (on && key !== "columnHeaders" && key !== "totals") onSelectSection?.(key);
  }
  return <fieldset disabled={readOnly} className="min-w-0">
    <ToggleChips label="In the file" items={REPORT_SECTIONS.map(key => ({ key, label: labels[key], on: sectionOn(spec, key) }))}
      onToggle={toggle} extra={!readOnly && <Button type="button" size="sm" variant="ghost" onClick={() => edit({ ...spec,
        sectionVisibility: { title: false, header: false, columnHeaders: false, totals: false, footer: false },
      })}>Data only</Button>} />
  </fieldset>;
}
