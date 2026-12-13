"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import type { ReportDatasetDto, ReportFileDto, ReportSpec, ReportTemplateDetail, ReportVersionDto } from "@starterkit/shared/contracts/reports";
import { REPORT_FORMATS } from "@starterkit/shared/reports";
import { history, type HistoryState } from "@starterkit/shared/editor-history";
import { Panel, Segmented, ErrorState, Notice, StatusChip } from "@starterkit/ui/ds";
import { useDelayedFlag } from "@starterkit/ui/motion";
import { LoadingShape } from "@/components/route-skeleton";
import { DESIGNER_SHAPE } from "./shapes";
import { JsonView } from "@starterkit/ui/ds/json-view";
import { copyText } from "@starterkit/ui/lib/clipboard";
import { RefreshIcon } from "@starterkit/ui/ui/icons";
import { Icon } from "@starterkit/ui/ui/icon";
import { Button } from "@starterkit/ui/ui/button";
import { toast } from "@starterkit/ui/ui/toast";
import { LazyConfirmActionDialog } from "@/components/lazy-confirm";
import { useLeaveGuard } from "@/lib/client/use-leave-guard";
import { PageHeader } from "@/components/shell/page-header";
import { api, errorText } from "@/lib/client/api";
import { createDraftSaver, type DraftSaveState } from "@/lib/client/draft-saver";
import { statusChip } from "@/lib/shared/categories";
import { REPORTS_KEY, reportRoot, reportTemplate, reportVersion } from "@/lib/shared/queries";
import { accessLost, reportHref, useDatasets, useReportAccess, useReportRead } from "./use-reports";
import { DataPane } from "./data-pane";
import { InspectorPane } from "./inspector-pane";
import { ReportCanvas } from "./report-canvas";
import { DocumentSettings } from "./document-settings";
import { Choice, TextField } from "./controls";
import { ParameterFields, reportParameters } from "./parameters";
import { ReportDrag } from "./report-drag";
import { SectionSettings } from "./section-settings";
import { SampleResult } from "./sample-result";
import type { ReportTextSection } from "@starterkit/shared/report-spec";
import { addColumn, duplicateColumn, moveColumns, removeColumn, replaceColumn, setOutputFormat, type ReportColumn } from "./spec-model";
import { useReportPreview } from "./use-report-preview";
import { useFileRequest } from "./use-file-request";

type Draft = { name: string; spec: ReportSpec };
const edits = history<Draft>({ limit: 100, groupMs: 1000 });
const saveLabel = { saved: "Saved", waiting: "Waiting to save", saving: "Saving draft", failed: "Couldn’t save draft", conflict: "A newer revision is available" };
type Access = ReturnType<typeof useReportAccess>;

export function DesignerPage({ space, id, version }: { space: string; id: string; version: string }) {
  const access = useReportAccess(space);
  const t = useReportRead<ReportTemplateDetail>(reportTemplate(space,id), access.canView);
  const v = useReportRead<ReportVersionDto>(reportVersion(space,id,version), access.canView);
  const d = useDatasets(space, access.canView);
  const missing = !t.data || !v.data || !d.data;
  const loading = useDelayedFlag(access.loading || (access.canView && missing && !t.error && !v.error && !d.error));
  if (access.loading) return <LoadingShape sections={DESIGNER_SHAPE} shown={loading} />;
  if (access.error && !access.canView && !accessLost(access.error)) return <ErrorState title="Couldn’t load report access" cause={errorText(access.error)} onRetry={access.retry} />;
  if (!access.canView) return <Notice tone="warn">You no longer have access to reports in this space.</Notice>;
  const error = t.error ?? v.error ?? d.error;
  if (error && (missing || [t.error, v.error, d.error].some(accessLost))) return <ErrorState title="Couldn’t open report designer" cause={errorText(error)}
    onRetry={() => { void t.refetch(); void v.refetch(); void d.refetch(); }} />;
  if (!t.data || !v.data || !d.data || loading) return <LoadingShape sections={DESIGNER_SHAPE} shown={loading} />;
  const dataset = d.data.items.find(item => item.key === t.data.dataset.key && item.version === t.data.dataset.version);
  if (!dataset) return <Notice tone="warn">This dataset is unavailable.</Notice>;
  const editable = access.canEdit && !t.data.archived && v.data.status === "draft";
  return <>{(error || access.error) && <Notice live tone="warn">{errorText(error ?? access.error)} Your draft is still open.</Notice>}<Designer key={`${space}-${version}`} {...{ space, access, editable, dataset }} template={t.data} version={v.data} /></>;
}

function Designer({ space, access, editable, dataset, template, version }: {
  space: string; access: Access; editable: boolean; dataset: ReportDatasetDto; template: ReportTemplateDetail; version: ReportVersionDto;
}) {
  const path = reportVersion(space,template.id,version.id).path;
  const parent = `${reportHref(space)}/templates/${template.id}`;
  const client = useQueryClient();
  const router = useRouter();
  const file = useFileRequest(space, !editable);
  const [sample, setSample] = useState<ReportFileDto | null>(null);
  const [seed, setSeed] = useState(() => ({ name: template.name, spec: version.spec, revision: version.revision }));
  const [doc, setDoc] = useState(() => edits.start({ name: seed.name, spec: seed.spec }));
  const [selected, setSelected] = useState<string | null>(null);
  const [selectedSection, setSelectedSection] = useState<ReportTextSection | null>(null);
  const [dataOpen, setDataOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const editor = useRef<HTMLDivElement>(null);
  function select(id: string | null) {
    setSelected(id);
    setSelectedSection(null);
    setSettingsOpen(true);
    if (id) requestAnimationFrame(() => {
      editor.current?.querySelector<HTMLButtonElement>(`th[data-column-id="${CSS.escape(id)}"] button`)?.focus({ preventScroll: true });
    });
  }
  function selectSection(key: ReportTextSection) {
    setSelected(null);
    setSelectedSection(key);
    setSettingsOpen(true);
  }
  const [state, setState] = useState<DraftSaveState<Draft>>({ kind: "saved", revision: seed.revision });
  const [activeAction,setActiveAction] = useState<string | null>(null);
  const busy = activeAction !== null;
  const guard = useLeaveGuard(state.kind !== "saved");
  const [requestedMasking, setRequestedMasking] = useState<"masked" | "full" | null>(null);
  const [problem,setProblem] = useState("");
  const [params,setParams] = useState("{}");
  const [savedName, setSavedName] = useState(template.name);
  const [json, setJson] = useState(doc.now.spec);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const saver = useRef<ReturnType<typeof createDraftSaver<Draft>> | null>(null);
  const revision = useRef(seed.revision);
  const retained = useRef<Draft | null>(null);
  const status = useRef<HTMLHeadingElement>(null);
  const templateName = useRef<HTMLInputElement>(null);
  const locked = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    let current = true;
    if (editable) {
      const writer = createDraftSaver<Draft>({ revision: revision.current,
        async save(draft, expected) {
          const result = await api<{ revision: number }>(path, { method: "PATCH", body: JSON.stringify({ ...draft, revision: expected }) });
          if (current) {
            if (retained.current === draft) retained.current = null;
            setSavedName(draft.name);
          }
          return result;
        },
        onState(s) { revision.current = s.revision; setState(s); },
      });
      saver.current = writer;
      if (retained.current) {
        writer.push(retained.current);
        timer.current = setTimeout(() => void writer.flush().catch(() => {}), 800);
      }
    }
    return () => {
      current = false; alive.current = false;
      clearTimeout(timer.current); saver.current?.dispose(); saver.current = null;
    };
  }, [seed, path, editable]);
  const { spec, name } = editable ? doc.now : { spec: version.spec, name: template.name };
  const preview = useReportPreview(path, spec, params, editable ? undefined : version.revision, access.canFull, editable ? savedName : template.name);
  useEffect(() => { const id = setTimeout(() => setJson(spec), 400); return () => clearTimeout(id); }, [spec]);

  function apply(next: HistoryState<Draft>) {
    if (!editable || locked.current) return;
    setDoc(next);
    if (next.now.spec !== doc.now.spec) preview.clear();
    setProblem("");
    retained.current = next.now;
    saver.current?.push(next.now);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void saver.current?.flush().catch(() => {}), 800);
  }
  function edit(next: ReportSpec, key?: string) { apply(edits.push(doc, { name, spec: next }, { key, at: Date.now() })); }
  function add(c: ReportColumn) { const next = addColumn(spec,c); if (next !== spec) { edit(next); select(c.id); } }
  async function run(label: string, action: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true; setActiveAction(label); setProblem("");
    try { await action(); }
    catch (e) { if (alive.current) setProblem(e instanceof SyntaxError ? "Enter parameters as a JSON object with text, numeric, boolean or null values." : errorText(e)); }
    finally { locked.current = false; if (alive.current) setActiveAction(null); }
  }
  async function flush() {
    if (!editable) return version.revision;
    await saver.current?.flush();
    return revision.current;
  }
  async function copyLocal(value: Draft) {
    if (await copyText(JSON.stringify(value,null,2))) toast.success("Local draft copied");
    else toast.error("Clipboard unavailable");
  }
  async function reload() {
    const [saved, header] = await Promise.all([api<ReportVersionDto>(path), api<ReportTemplateDetail>(reportTemplate(space,template.id).path)]);
    const draft = { name: header.name, spec: saved.spec };
    revision.current = saved.revision; retained.current = null;
    setSavedName(header.name); setSeed({ ...draft, revision: saved.revision }); setDoc(edits.start(draft)); setState({ kind: "saved", revision: saved.revision }); select(null); preview.clear();
    client.setQueryData(reportVersion(space,template.id,version.id).key,saved); client.setQueryData(reportTemplate(space,template.id).key,header);
    status.current?.focus();
  }
  const shownPreview = preview.result;
  const fileMasking = access.canFull ? requestedMasking ?? spec.output.masking : "masked";
  const column = spec.columns.find(c => c.id === selected);
  const prefix = `columns.${spec.columns.findIndex(c => c.id === selected)}.`;
  const columnProblems = Object.fromEntries((!preview.stale && shownPreview?.problems || []).filter(p => p.path.startsWith(prefix)).map(p => [p.path.slice(prefix.length), p.message]));
  const index = spec.columns.findIndex(c => c.id === selected);
  function move(direction: number) {
    const adjacent = spec.columns[index + direction];
    if (!column || !adjacent) return;
    const order = spec.columns.map(c => c.id);
    order[index] = adjacent.id;
    order[index + direction] = column.id;
    edit(moveColumns(spec, order));
  }
  const sampleIndex = shownPreview?.columns.findIndex(c => c.id === selected) ?? -1;
  const example = !preview.stale && sampleIndex >= 0 ? shownPreview?.lines.find(l => l.kind === "detail")?.cells[sampleIndex] : undefined;
  function generate() {
    void run("file", async () => {
      const values = reportParameters(spec,params);
      const expected = await flush();
      const generated = await file(editable ? `${path}/sample` : `${reportRoot(space)}/files`, editable ? { revision: expected } : { templateId: template.id }, fileMasking, values);
      if (editable && alive.current) setSample(generated);
    });
  }
  return <div ref={editor} className="grid min-w-0 gap-section" onKeyDown={e => {
    if (!editable || busy || e.defaultPrevented || e.nativeEvent.isComposing || (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="dialog"], [role="menu"]'))) return;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey ? doc.future.length : doc.past.length) apply(e.shiftKey ? edits.redo(doc) : edits.undo(doc));
    } else if ((e.key === "Delete" || e.key === "Backspace") && column && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !e.repeat) {
      e.preventDefault(); edit(removeColumn(spec, column.id)); select(null);
      status.current?.focus({ preventScroll: true });
    }
  }}>
    <PageHeader title={name || "Untitled report"} crumb={`Version ${version.version}`} trail={[{ label: template.name, href: parent }]}
      status={<StatusChip {...statusChip(version.status, version.status === "active" ? "Active" : version.status === "draft" ? "Draft" : "Retired")} />}
      description={`Version ${version.version} · ${dataset.label}`} actions={editable ? <>
        <Button variant="ghost" size="sm" disabled={busy || !doc.past.length} aria-keyshortcuts="Control+Z Meta+Z" onClick={() => apply(edits.undo(doc))}>Undo</Button>
        <Button variant="ghost" size="sm" disabled={busy || !doc.future.length} aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z" onClick={() => apply(edits.redo(doc))}>Redo</Button>
        <Button variant="secondary" pending={activeAction === "file"} disabled={!spec.columns.length || busy && activeAction !== "file"} onClick={generate}>Test with real data</Button>
        <Button pending={activeAction === "activate"} disabled={!spec.columns.length || busy && activeAction !== "activate" || state.kind === "conflict" || state.kind === "failed"} onClick={() => void run("activate", async () => {
        const expected = await flush();
        const activatePath = `${path}/activate`;
        await api(activatePath, { method: "POST", body: JSON.stringify({ revision: expected }) });
        await client.invalidateQueries({ queryKey: REPORTS_KEY }); toast.success("Version activated");
      })}>Activate version</Button></> : undefined}
      more={editable ? [{ label: "Discard draft", destructive: true, confirm: { title: "Discard draft?", description: "This removes this draft version.", onConfirm: async () => {
        const expected = await flush(); await api(path,{ method: "DELETE",body: JSON.stringify({ revision: expected }) });
        router.replace(parent); void client.invalidateQueries({ queryKey: REPORTS_KEY });
      } } }] : []} />
    {(editable || state.kind !== "saved") && <section aria-label="Draft changes" className="flex flex-wrap items-center gap-2">
      <h2 tabIndex={-1} ref={status} aria-live="polite" className="text-body-sm text-fg-2">{editable ? saveLabel[state.kind] : "This version is now read-only"} · Revision {state.revision}</h2>
      {editable && state.kind === "failed" && <Button variant="secondary" onClick={() => { status.current?.focus(); saver.current?.retry(); }}><Icon icon={RefreshIcon} />Retry save</Button>}
      {(state.kind === "conflict" || !editable) && <>
        <Button variant="secondary" onClick={() => void copyLocal(state.kind === "conflict" ? state.local : doc.now)}>Copy local JSON</Button>
        <Button pending={activeAction === "reload"} disabled={busy && activeAction !== "reload"} variant="secondary" onClick={() => void run("reload", reload)}>Reload saved version</Button>
      </>}
    </section>}
    {problem && <Notice live tone="error">{problem}</Notice>}
    {editable && sample && <SampleResult space={space} sample={sample} canDownload={access.canDownload} canFull={access.canFull} />}
    <ReportDrag spec={spec} dataset={dataset} disabled={!editable || busy} onChange={edit} onSelect={select}>
    <div className={editable ? "grid min-w-0 items-start gap-section xl:grid-cols-[16rem_minmax(0,1fr)_18rem]" : "grid min-w-0 gap-section"}>
      {editable && <Panel title="Data" className="xl:sticky xl:top-3" collapsible={{ open: dataOpen, onOpenChange: setDataOpen, what: "fields" }}>
        <fieldset disabled={busy}><DataPane {...{ dataset, spec, add }} disabled={busy} /></fieldset>
      </Panel>}
      <Panel title="Report" bodyClassName="grid min-w-0 gap-list" actions={editable ? <fieldset disabled={busy}><Segmented label="File format" value={spec.output.format}
        options={REPORT_FORMATS.map(format => ({ value: format, label: format === "txt" ? "Text" : format.toUpperCase() }))}
        onChange={format => edit(setOutputFormat(spec, format))} /></fieldset> : undefined}>
        <section aria-label="Canvas" className="grid min-w-0 gap-list">
          <fieldset disabled={busy} className="min-w-0"><ReportCanvas {...{ spec, selected, select, selectedSection, selectSection, dataset, add, edit, preview }} readOnly={!editable} /></fieldset>
        </section>
        <section aria-label="Preview and generation" className="grid min-w-0 gap-list">
          <ParameterFields spec={spec} raw={params} onChange={p => { setParams(p); preview.clear(); }} />
          <Choice label="File data" value={fileMasking} options={access.canFull ? [["masked","Masked"],["full","Full data"]] : [["masked","Masked"]]} onChange={setRequestedMasking} />
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" pending={activeAction === "preview" || preview.busy} disabled={!spec.columns.length || busy && activeAction !== "preview" || (spec.output.masking === "full" && !access.canFull)} onClick={() => void run("preview", async () => {
              await preview.previewSaved(reportParameters(spec,params), flush);
            })}>Preview sample</Button>
            {!editable && access.canGenerate && !template.archived && version.status === "active" &&
              <Button variant="secondary" pending={activeAction === "file"} disabled={busy && activeAction !== "file"} onClick={generate}>Generate report</Button>}
          </div>
        </section>
      </Panel>
      {editable && <Panel title="Settings" className="xl:sticky xl:top-3" collapsible={{ open: settingsOpen, onOpenChange: setSettingsOpen, what: "settings" }}>
        <fieldset disabled={busy} className="min-w-0">{column ? <InspectorPane sample={example} moveLeft={index > 0 ? () => move(-1) : undefined} moveRight={index < spec.columns.length - 1 ? () => move(1) : undefined} format={spec.output.format} problems={columnProblems} column={column} fields={dataset.fields} atLimit={spec.columns.length >= 100}
          change={(c,k) => edit(replaceColumn(spec,c), k && `${c.id}.${k}`)}
          duplicate={() => { const id = crypto.randomUUID(); edit(duplicateColumn(spec,column.id,id)); select(id); }}
          remove={() => { edit(removeColumn(spec,column.id)); select(null); requestAnimationFrame(() => templateName.current?.focus()); }} /> : selectedSection ? <SectionSettings spec={spec} section={selectedSection} fields={dataset.fields} edit={edit} /> : <div className="grid min-w-0 gap-list">
          <TextField inputRef={templateName} label="Template name" maxLength={160} value={name} onChange={value => apply(edits.push(doc,{ name: value, spec },{ at: Date.now(),key: "name" }))} />
          <DocumentSettings {...{ spec, edit }} fields={dataset.fields} canFull={access.canFull} />
        </div>}</fieldset>
      </Panel>}
    </div>
    </ReportDrag>
    {guard.leaving && <LazyConfirmActionDialog open onOpenChange={open => { if (!open) guard.stay(); }} auditFields={false} reasons={[]} destructive
      title="Leave without saving" description="Your report design has unsaved changes." impact={["Unsaved edits will be discarded."]} actionLabel="Leave page"
      onCloseAutoFocus={e => { e.preventDefault(); guard.restoreFocus(); }} onConfirm={async () => guard.leave()} />}
    <details className="min-w-0"><summary className="cursor-pointer py-2 text-label">Design JSON</summary><JsonView label="Report design JSON" code={JSON.stringify(json,null,2)} /></details>
  </div>;
}
