"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import type { Page } from "@starterkit/shared/contracts/common";
import type { ReportConfigurationDto, ReportFileDto, ReportTemplateDetail, ReportTemplateDto, ReportVersionDto } from "@starterkit/shared/contracts/reports";
import { Notice } from "@starterkit/ui/ds";
import { Button } from "@starterkit/ui/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@starterkit/ui/ui/dialog";
import { api, errorText } from "@/lib/client/api";
import { REPORTS_KEY, reportFile, reportFiles, reportRoot, reportTemplate, reportTemplates, reportVersion } from "@/lib/shared/queries";
import { Choice, TextField } from "./controls";
import { ParameterFields, reportParameters } from "./parameters";
import { fileStates } from "./report-columns";
import { useFileRequest } from "./use-file-request";
import { accessLost, reportHref, useReportAccess, useReportRead } from "./use-reports";

export function GenerateDialog({ space, designId, save, saved, close }: {
  space: string; designId?: string; save?: boolean; saved?: ReportConfigurationDto; close: () => void;
}) {
  const client = useQueryClient();
  const [name, setName] = useState("");
  const [requestId] = useState(() => crypto.randomUUID());
  const access = useReportAccess(space);
  const make = useFileRequest(space, false);
  const [page, setPage] = useState(1);
  const [picked, setPicked] = useState(designId ?? "");
  const [raw, setRaw] = useState("{}");
  const [masking, setMasking] = useState<ReportFileDto["masking"] | null>(null);
  const [made, setMade] = useState<ReportFileDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const can = access.canView && access.canGenerate && (saved?.masking !== "full" || access.canFull);
  const path = reportTemplates(space).path + "?pageSize=25&page=" + page;
  const options = useReportRead<Page<ReportTemplateDto>>({ path, key: [...REPORTS_KEY, path] }, can && !designId && !saved && !made);
  const design = useReportRead<ReportTemplateDetail>(reportTemplate(space, picked), can && !!picked && !made);
  const active = design.data?.versions.find(v => v.status === "active");
  const v = useReportRead<ReportVersionDto>(reportVersion(space, picked, active?.id ?? ""), can && !!active && !made);
  const fileRead = reportFile(space, made?.id ?? "");
  const result = useReportRead<ReportFileDto>(fileRead, access.canView && !!made);
  const denied = accessLost(result.error) || !access.canView;
  const file = denied ? undefined : result.data ?? made;
  const spec = !design.error && !v.error && !design.data?.archived ? v.data?.spec : undefined;
  const fileMasking = access.canFull ? masking ?? spec?.output.masking ?? "masked" : "masked";
  const queryError = made ? result.error : options.error ?? design.error ?? v.error;
  function choose(id: string) {
    setPicked(id);
    setRaw("{}");
    setMasking(null);
    setError("");
  }
  async function generate() {
    if (!can || busy || !spec && !saved || made) return;
    setBusy(true);
    setError("");
    try {
      if (saved) {
        const file = await api<ReportFileDto>(reportRoot(space) + "/configurations/" + saved.id + "/files", {
          method: "POST", body: JSON.stringify({ idempotencyKey: requestId }),
        });
        setMade(file);
        void client.invalidateQueries({ queryKey: REPORTS_KEY });
      } else if (spec) {
        const values = reportParameters(spec, raw);
        if (save) {
          await api(reportRoot(space) + "/configurations", { method: "POST",
            body: JSON.stringify({ id: requestId, name: name.trim(), templateId: picked, masking: fileMasking, parameters: values }) });
          await client.invalidateQueries({ queryKey: REPORTS_KEY });
          close();
        } else setMade(await make(reportFiles(space).path, { templateId: picked }, fileMasking, values));
      }
    } catch (e) {
      setError(e instanceof SyntaxError ? "Enter valid parameter values before generating the report." : errorText(e));
    } finally { setBusy(false); }
  }
  return <Dialog open onOpenChange={open => { if (!open && !busy) close(); }}>
    <DialogContent phone="top" className="max-h-[calc(100dvh-2rem)] grid-rows-[minmax(0,1fr)]">
      <form className="flex min-h-0 flex-col" onSubmit={e => { e.preventDefault(); void generate(); }}>
        <DialogHeader>
          <DialogTitle>{made ? "Report file" : save ? "Add report" : "Generate report"}</DialogTitle>
          <DialogDescription>{made ? "This file is also available in the report history." : save ? "Save a design and its parameters to your report library." : saved ? "Use your saved settings with the current active design." : "Generate a file using the active version of a report design."}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {!made && saved && can && <p className="text-body">{saved.name} · {saved.templateName} · {saved.masking === "masked" ? "Masked" : "Full data"}</p>}
          {!made && !saved && can && <fieldset disabled={busy} className="grid min-w-0 gap-list">
            {save && <TextField label="Report name" value={name} onChange={setName} maxLength={160} />}
            {designId ? <p className="text-label">{design.data?.name}</p> : <>
              <Choice label="Report design" value={picked}
                options={[["", "Select a design"], ...(options.data?.items ?? []).filter(t => !t.archived).map(t => [t.id, t.name] as const)]}
                onChange={choose} />
              {options.data && options.data.total > options.data.pageSize && <div className="flex flex-wrap items-center gap-2">
                <Button type="button" size="sm" variant="secondary" disabled={page === 1} onClick={() => { choose(""); setPage(page - 1); }}>Previous designs</Button>
                <Button type="button" size="sm" variant="secondary" disabled={page * options.data.pageSize >= options.data.total}
                  onClick={() => { choose(""); setPage(page + 1); }}>Next designs</Button>
              </div>}
              {options.data?.total === 0 && <Notice>No report designs yet. Create and activate a design to generate a file.</Notice>}
            </>}
            {picked && design.data && !design.error && !spec && !v.error && (!active || design.data.archived) &&
              <Notice tone="warn">{design.data.archived ? "Restore this design before generating a report." : "Activate a version of this design before generating a report."}</Notice>}
            {spec && <>
              <p className="text-body-sm text-fg-2">Version {v.data?.version} · {spec.output.format.toUpperCase()}</p>
              <ParameterFields spec={spec} raw={raw} onChange={setRaw} />
              <Choice label="File data" value={fileMasking} onChange={setMasking}
                options={access.canFull ? [["masked", "Masked"], ["full", "Full data"]] : [["masked", "Masked"]]} />
            </>}
          </fieldset>}
          {made && file && (file.masking !== "full" || access.canFull) && <Notice live tone={file.state === "ready" ? "success" : file.state === "queued" || file.state === "running" ? "progress" : "warn"}>
            {fileStates[file.state].label} · {file.filename}{file.error && <span className="block">{file.error}</span>}
          </Notice>}
          {(!made && !can || made && (denied || file?.masking === "full" && !access.canFull)) && <Notice tone="warn">Report access is unavailable.</Notice>}
          {(queryError || error) && <Notice tone="error" live>{error || errorText(queryError)}</Notice>}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy} onClick={close}>{made ? "Close" : "Cancel"}</Button>
          {!made && <Button type="submit" variant="create-solid" pending={busy} disabled={!can || !spec && !saved || save && !name.trim()}>{save ? "Save report" : "Make report"}</Button>}
          {made && file && (file.masking !== "full" || access.canFull) && <>
            {(file.state === "queued" || file.state === "running" || result.error) && <Button type="button" variant="ghost"
              pending={result.isFetching} onClick={() => void result.refetch()}>Refresh status</Button>}
            <Button asChild variant="secondary"><Link href={reportHref(space) + "/files/" + file.id}>File details</Link></Button>
            {file.state === "ready" && access.canDownload && <Button asChild><a download href={fileRead.path + "/download"}>Download file</a></Button>}
          </>}
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
