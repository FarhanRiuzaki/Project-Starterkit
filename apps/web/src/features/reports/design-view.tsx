"use client";

import { useState } from "react";
import type { ReportDatasetDto, ReportVersionDto } from "@starterkit/shared/contracts/reports";
import { Notice } from "@starterkit/ui/ds";
import { ParameterFields } from "./parameters";
import { ReportCanvas } from "./report-canvas";
import { ReportDrag } from "./report-drag";
import { useReportPreview } from "./use-report-preview";

const readOnly = () => {};

export function DesignView({ path, name, dataset, version, canFull }: {
  path: string; name: string; dataset: ReportDatasetDto; version: ReportVersionDto; canFull: boolean;
}) {
  const [raw, setRaw] = useState("{}");
  const { spec } = version;
  const preview = useReportPreview(path, spec, raw, version.revision, canFull, name);
  return <div className="grid min-w-0 gap-list">
    <ParameterFields spec={spec} raw={raw} onChange={next => { setRaw(next); preview.clear(); }} />
    {!canFull && spec.output.masking === "full" && <Notice>Full-data access is required to preview rows from this design.</Notice>}
    <ReportDrag spec={spec} dataset={dataset} disabled onChange={readOnly} onSelect={readOnly}>
      <ReportCanvas spec={spec} dataset={dataset} readOnly selected={null} selectedSection={null} select={readOnly}
        selectSection={readOnly} add={readOnly} edit={readOnly} preview={preview} />
    </ReportDrag>
  </div>;
}
