import { Disclosure } from "@starterkit/ui/ds";
import type { ReportDatasetDto } from "@starterkit/shared/contracts/reports";

export function DatasetSource({ dataset }: { dataset: ReportDatasetDto }) {
  return <Disclosure summary={`Data source · ${dataset.module}`}>
    <div className="mt-2 grid min-w-0 gap-2 text-body-sm text-fg-2">
      <p>{dataset.label} · Version {dataset.version}</p>
      {dataset.sourceTable && <p>Source table <code>{dataset.sourceTable}</code></p>}
      {dataset.references.length > 0 && <ul aria-label="Referenced tables" className="grid gap-1">
        {dataset.references.map(ref => <li className="break-words" key={JSON.stringify(ref)}>
          <code>{ref.columns.join(", ")}</code> → <code>{ref.table} ({ref.referencedColumns.join(", ")})</code>
        </li>)}
      </ul>}
    </div>
  </Disclosure>;
}
