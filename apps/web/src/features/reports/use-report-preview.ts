"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PreviewReportBody, ReportPreviewDto, ReportSpec } from "@starterkit/shared/contracts/reports";
import { reportPatterns } from "@starterkit/shared/report-spec";
import { api, errorText } from "@/lib/client/api";
import { parameterKeys, reportParameters } from "./parameters";
import { accessLost } from "./use-reports";

export function useReportPreview(path: string, spec: ReportSpec, raw: string, savedRevision: number | undefined, canFull: boolean, savedName: string) {
  const scope = `${path}/${savedRevision === undefined ? "draft" : "stored"}/${spec.output.masking}`;
  const allowed = spec.output.masking === "masked" || canFull;
  const [sample, setSample] = useState<{ scope: string; result: ReportPreviewDto } | null>(null);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const controller = useRef<AbortController | null>(null);
  // A change of grants, masking or draft/read-only context retires the protected sample immediately.
  if (sample && (!allowed || sample.scope !== scope)) setSample(null);

  const generation = useRef(0);
  const cancel = useCallback(() => {
    generation.current++;
    clearTimeout(timer.current);
    controller.current?.abort();
  }, []);
  const run = useCallback(async (body: PreviewReportBody) => {
    cancel();
    if (!allowed) return;
    const request = new AbortController();
    controller.current = request;
    setBusy(true); setError("");
    try {
      const previewPath = `${path}/preview`;
      const result = await api<ReportPreviewDto>(previewPath, { method: "POST", body: JSON.stringify(body), signal: request.signal });
      if (!request.signal.aborted) { setSample({ scope, result }); setStale(false); }
    } catch (e) {
      if (!request.signal.aborted) {
        if (accessLost(e)) setSample(null);
        setError(errorText(e)); setStale(true);
      }
    } finally {
      if (controller.current === request) setBusy(false);
    }
  }, [allowed, cancel, path, scope]);

  // The server expands {name} using persisted metadata. Refresh after a name save when it affects the visible sample.
  const sectionName = reportPatterns(spec).some(({ pattern }) => pattern.includes("{name}")) ? savedName : undefined;
  useEffect(() => {
    if (!allowed || !spec.columns.length) return;
    let parameters: PreviewReportBody["parameters"];
    try { parameters = reportParameters(spec,raw); } catch { return; }
    if ([...parameterKeys(spec)].some(key => !Object.hasOwn(parameters, key))) return;
    const input = savedRevision === undefined ? { spec, parameters } : { revision: savedRevision, parameters };
    timer.current = setTimeout(() => { void run(input); }, 400);
    return cancel;
  }, [allowed, cancel, raw, run, savedRevision, sectionName, spec]);
  useEffect(() => cancel, [allowed, cancel, scope]);

  async function previewSaved(parameters: PreviewReportBody["parameters"], flush: () => Promise<number>) {
    cancel();
    const input = generation.current;
    const revision = await flush();
    if (generation.current === input) void run({ revision, parameters });
  }

  function clear() {
    cancel();
    setStale(true); setError(""); setBusy(false);
  }
  const hasColumns = spec.columns.length > 0;
  return { result: hasColumns ? sample?.result ?? null : null, error: hasColumns ? error : "", busy: hasColumns && busy, stale: hasColumns && stale, clear, previewSaved };
}
