"use client";

import { useState } from "react";
import { readableActivityChanges, auditJson } from "@starterkit/shared/audit-readable";
import type { ActivityChangeRow } from "@starterkit/shared/audit-changes";
import { Segmented } from "@starterkit/ui/ds/segmented";
import { JsonView } from "@starterkit/ui/ds/json-view";
import { Notice } from "@starterkit/ui/ds/notice";

function ChangeRows({ rows }: { rows: ActivityChangeRow[] }) {
  return <dl className="min-w-0 overflow-hidden rounded-lg border border-line text-body-sm">
    {rows.map(row => <div key={row.key} className="grid min-w-0 gap-2 border-b border-line p-3 last:border-b-0">
      <dt className="min-w-0 break-words text-label text-fg">{row.label}</dt>
      <dd className="min-w-0">
        {row.kind === "value" ? <p className="whitespace-pre-wrap break-words text-fg-2">{row.value}</p> : <dl className="grid min-w-0 gap-2 md:grid-cols-2">
          <div className="grid min-w-0 content-start gap-1 rounded-sm bg-down-soft p-2.5"><dt className="text-caption text-down-ink">Before</dt><dd className="min-w-0 whitespace-pre-wrap break-words text-fg">{row.before}</dd></div>
          <div className="grid min-w-0 content-start gap-1 rounded-sm bg-healthy-soft p-2.5"><dt className="text-caption text-healthy-ink">After</dt><dd className="min-w-0 whitespace-pre-wrap break-words text-fg">{row.after}</dd></div>
        </dl>}
      </dd>
    </div>)}
  </dl>;
}

/** One generic comparison for every module; the JSON tab retains all recorded, redacted evidence. */
export function DiffView({ action, before, after }: { action: string; before: unknown; after: unknown }) {
  const [view, setView] = useState<"comparison" | "json">("comparison");
  const result = readableActivityChanges(action, before, after);
  return <section aria-labelledby="diff-title" className="grid min-w-0 gap-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h3 id="diff-title" className="text-title-3 text-fg">{result.heading}</h3>
      <Segmented label="Audit display" value={view} onChange={setView} options={[{ value: "comparison", label: "Comparison" }, { value: "json", label: "JSON" }]} />
    </div>
    {view === "comparison" ? <>
      {result.message && <p className="text-body-sm text-fg-3">{result.message}</p>}
      {result.rows.length > 0 && <ChangeRows rows={result.rows} />}
      {result.technicalRows.length > 0 && <details className="min-w-0 rounded-md border border-line p-3">
        <summary className="cursor-pointer rounded-sm text-label text-fg-2">Record details ({result.technicalRows.length})</summary>
        <div className="pt-3"><ChangeRows rows={result.technicalRows} /></div>
      </details>}
      {result.truncated && <Notice>Showing the first recorded fields. Open JSON for the complete snapshot.</Notice>}
    </> : <>
      <p className="text-body-sm text-fg-3">Recorded snapshots. Sensitive fields remain masked.</p>
      <div className="grid min-w-0 gap-3 md:grid-cols-2">
        <div className="grid min-w-0 content-start gap-2"><h4 className="text-label text-fg-2">Before</h4><JsonView label="Before JSON" code={auditJson(before)} /></div>
        <div className="grid min-w-0 content-start gap-2"><h4 className="text-label text-fg-2">After</h4><JsonView label="After JSON" code={auditJson(after)} /></div>
      </div>
    </>}
  </section>;
}
