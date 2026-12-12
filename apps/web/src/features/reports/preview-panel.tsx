import { Button } from "@starterkit/ui/ui/button";
import { Notice } from "@starterkit/ui/ds";
import type { ReportPreviewDto } from "@starterkit/shared/contracts/reports";

export function PreviewPanel({ result, error, busy, stale, onSelectColumn }: { result: ReportPreviewDto | null; error: string; busy: boolean; stale: boolean; onSelectColumn?: (id: string) => void }) {
  if (!result) return error ? <Notice tone="error" live>{error}</Notice> : busy ? <Notice live tone="progress">Updating sample preview</Notice> : null;
  return <section aria-label="Sample preview" className="grid min-w-0 gap-list">
    <h2 className="text-label">Sample preview</h2>
    {error && <Notice tone="error" live>{error}</Notice>}
    {busy ? <Notice tone="progress" live>Updating sample preview</Notice> : stale && <Notice live>Design changed. Preview the sample again to see your changes.</Notice>}
    {!!result.problems.length && <Notice tone="error" live lines={result.problems.map((p,i) => ({ key: String(i), text: `${p.path} · ${p.message}` }))} />}
    {!result.problems.length && <>
      <p className="text-body-sm text-fg-2">{result.rows.length} sample rows from {result.scanned} records scanned. Totals apply to the sample.</p>
      <div className="scroll-quiet overflow-auto rounded-md border border-line" tabIndex={0} role="region" aria-label="Sample rows and totals">
        <table className="w-full text-left text-body-sm"><caption className="sr-only">Sample rows and totals</caption><tbody>
          {result.lines.map((line,i) => <tr key={i} className="border-b border-line">
            {line.label === "columns" ? line.cells.map((v,n) => <th key={n} scope="col" className="p-2">{onSelectColumn && !stale && result.columns[n]
              ? <Button size="sm" variant="ghost" aria-label={`Edit column ${v}`} onClick={() => onSelectColumn(result.columns[n]!.id)}>{v}</Button> : v}</th>)
              : line.kind === "detail" ? line.cells.map((v,n) => <td key={n} className="p-2">{v}</td>)
                : <td colSpan={Math.max(1,result.columns.length)} className="p-2">{["total","subtotal"].includes(line.kind) ? [line.label,...line.cells].join(" · ") : line.cells.join(" · ")}</td>}
          </tr>)}
        </tbody></table>
      </div>
    </>}
  </section>;
}
