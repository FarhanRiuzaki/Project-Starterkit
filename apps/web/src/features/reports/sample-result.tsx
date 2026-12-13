import Link from "next/link";
import type { ReportFileDto } from "@starterkit/shared/contracts/reports";
import { Notice } from "@starterkit/ui/ds";
import { Button } from "@starterkit/ui/ui/button";
import { errorText } from "@/lib/client/api";
import { reportFile } from "@/lib/shared/queries";
import { fileStates } from "./report-columns";
import { accessLost, reportHref, useReportRead } from "./use-reports";

export function SampleResult({ space, sample, canDownload, canFull }: {
  space: string; sample: ReportFileDto; canDownload: boolean; canFull: boolean;
}) {
  const read = reportFile(space, sample.id);
  const result = useReportRead<ReportFileDto>(read);
  if (accessLost(result.error) || (sample.masking === "full" && !canFull)) {
    return <Notice live tone="warn">You no longer have access to this sample.</Notice>;
  }
  const file = result.data ?? sample;
  const pending = file.state === "queued" || file.state === "running";
  return <section aria-label="Sample file" className="flex min-w-0 flex-wrap items-center gap-2">
    <Notice live tone={result.error || file.state === "failed" ? "error" : pending ? "progress" : file.state === "ready" ? "success" : "warn"}>
      Sample · {fileStates[file.state].label} · Revision {file.revision}{file.error && ` · ${file.error}`}{result.error && ` · ${errorText(result.error)}`}
    </Notice>
    {file.state === "ready" && canDownload && <Button size="sm" asChild><a download href={read.path + "/download"}>Download file</a></Button>}
    <Button size="sm" variant="link" asChild><Link href={reportHref(space) + "/files/" + file.id}>Sample details</Link></Button>
    {(pending || result.error) && <Button size="sm" variant="ghost" pending={result.isFetching} onClick={() => void result.refetch()}>Refresh status</Button>}
  </section>;
}
