"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { history, type HistoryState } from "@starterkit/shared/editor-history";
import { ChunkBoundary, MappingList, Notice, Segmented } from "@starterkit/ui/ds";
import { JsonView } from "@starterkit/ui/ds/json-view";
import { FieldMap, type FieldMapGraph, type FieldMapProps, type MapEdge, type SourceTable, type TargetField } from "@starterkit/ui/flow";
import { copyText } from "@starterkit/ui/lib/clipboard";
import { Button } from "@starterkit/ui/ui/button";
import { Icon } from "@starterkit/ui/ui/icon";
import { CopyIcon, RefreshIcon } from "@starterkit/ui/ui/icons";
import { toast } from "@starterkit/ui/ui/toast";
import { ApiError } from "@/lib/client/api";
import { createDraftSaver, type DraftSaveState } from "@/lib/client/draft-saver";

const sources: SourceTable[] = [{ id: "staff", label: "Staff", fields: [
  { key: "staff.name", label: "Name", type: "text", example: "Alex" },
  { key: "staff.team", label: "Team", type: "text", example: "Operations" },
] }];
const targets: TargetField[] = [
  { path: "profile.name", label: "Display name", type: "text", required: true, state: "unmapped" },
  { path: "profile.team", label: "Department responsible for international purchase and sales orders", type: "text", required: false, state: "unmapped" },
  { path: "profile.created", label: "Created date", type: "date", required: true, state: "auto" },
];
type Snapshot = readonly MapEdge[];
const initialDraft = { revision: 1, edges: [] as Snapshot };
const referenceEdges: Snapshot = [{ sourceKey: "staff.name", targetPath: "profile.name" }];
const edits = history<Snapshot>({ limit: 100, groupMs: 1000 });
const saveDelay = 800;
const previewDelay = 400;
const sampleRequestTime = 700;

const SAVE_STATUS = {
  saved: { label: "Saved", tone: "success" },
  waiting: { label: "Waiting to save", tone: "info" },
  saving: { label: "Saving draft", tone: "progress" },
  failed: { label: "Couldn't save draft", tone: "error" },
  conflict: { label: "A newer revision is available", tone: "warn" },
} as const;

const json = (edges: Snapshot) => JSON.stringify(edges, null, 2);
const graphOf = (edges: Snapshot): FieldMapGraph => ({
  sources, edges, targets: targets.map(field => edges.some(edge => edge.targetPath === field.path) ? { ...field, state: "mapped" } : field),
});

function ReadOnlyMapping() {
  const [selected, onSelect] = useState<string | null>(null);
  return <section aria-label="Read-only mapping" className="grid min-w-0 gap-2">
    <h3 className="text-label">Read-only mapping</h3>
    <ChunkBoundary>
      <FieldMap graph={graphOf(referenceEdges)} selected={selected} onSelect={onSelect} onConnect={() => {}} onRemove={() => {}} readOnly />
    </ChunkBoundary>
  </section>;
}

export function FieldMappingExample() {
  const [document, setDocument] = useState(() => edits.start(initialDraft.edges));
  const [selected, onSelect] = useState<string | null>(null);
  const [mode, setMode] = useState<"list" | "canvas">("list");
  const [compare, setCompare] = useState(false);
  const [preview, setPreview] = useState(initialDraft.edges);
  const [saveState, setSaveState] = useState<DraftSaveState<Snapshot>>({ kind: "saved", revision: initialDraft.revision });
  const [saved, setSaved] = useState(initialDraft.edges);
  const [failureArmed, setFailureArmed] = useState(false);
  const backend = useRef(initialDraft);
  const failNext = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const saver = useRef<ReturnType<typeof createDraftSaver<Snapshot>>>(null);
  const savingHeading = useRef<HTMLHeadingElement>(null);

  const startSaver = useCallback(() => {
    clearTimeout(timer.current);
    saver.current?.dispose();
    saver.current = createDraftSaver<Snapshot>({
      revision: backend.current.revision,
      async save(edges, revision) {
        const fail = failNext.current;
        failNext.current = false;
        setFailureArmed(false);
        await new Promise<void>(resolve => setTimeout(resolve, sampleRequestTime));
        if (fail) throw new TypeError("Sample connection failed");
        if (revision !== backend.current.revision) throw new ApiError(409, "stale_revision", "A newer revision is available.");
        backend.current = { revision: revision + 1, edges };
        return { revision: backend.current.revision };
      },
      onState(state) {
        setSaveState(state);
        if (state.revision === backend.current.revision) setSaved(backend.current.edges);
      },
    });
  }, []);

  useEffect(() => {
    startSaver();
    return () => {
      clearTimeout(timer.current);
      saver.current?.dispose();
    };
  }, [startSaver]);

  useEffect(() => {
    const timeout = setTimeout(() => setPreview(document.now), previewDelay);
    return () => clearTimeout(timeout);
  }, [document.now]);

  function apply(next: HistoryState<Snapshot>) {
    setDocument(next);
    saver.current?.push(next.now);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void saver.current?.flush().catch(() => {}), saveDelay);
  }

  function reloadSaved() {
    setDocument(edits.start(backend.current.edges));
    setPreview(backend.current.edges);
    onSelect(null);
    startSaver();
    savingHeading.current?.focus();
  }

  async function copyLocal(edges: Snapshot) {
    if (await copyText(json(edges))) toast.success("Local draft copied");
    else toast.error("Couldn't copy the local draft. Select the preview and copy it manually.");
  }

  const props: FieldMapProps = {
    graph: graphOf(document.now),
    selected, onSelect,
    onConnect: (sourceKey, targetPath) => apply(edits.push(document, [
      ...document.now.filter(edge => edge.targetPath !== targetPath), { sourceKey, targetPath },
    ], { at: Date.now() })),
    onRemove: path => apply(edits.push(document, document.now.filter(edge => edge.targetPath !== path), { at: Date.now() })),
  };
  const status = SAVE_STATUS[saveState.kind];

  return <section aria-label="Field mapping example" className="grid min-w-0 gap-list">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Segmented label="Mapping view" value={mode} onChange={setMode} options={[{ value: "list", label: "List" }, { value: "canvas", label: "Canvas" }]} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="secondary" size="sm" disabled={!document.past.length} onClick={() => apply(edits.undo(document))}>Undo</Button>
        <Button type="button" variant="secondary" size="sm" disabled={!document.future.length} onClick={() => apply(edits.redo(document))}>Redo</Button>
        <Button type="button" variant="secondary" size="sm" aria-expanded={compare} onClick={() => setCompare(open => !open)}>{compare ? "Hide read-only comparison" : "Show read-only comparison"}</Button>
      </div>
    </div>
    {mode === "list" ? <MappingList {...props} /> : <ChunkBoundary><FieldMap {...props} /></ChunkBoundary>}
    {compare && <ReadOnlyMapping />}
    <div className="grid min-w-0 gap-list xl:grid-cols-2">
      <div className="grid min-w-0 content-start gap-2">
        <h3 className="text-label">Mapping preview</h3>
        <JsonView label="Mapping preview" code={json(preview)} />
      </div>
      <div role="group" aria-label="Draft saving" className="grid min-w-0 content-start gap-2">
        <h3 ref={savingHeading} tabIndex={-1} className="text-label">Draft saving</h3>
        <Notice live tone={status.tone}>{status.label} · Revision {saveState.revision}</Notice>
        <p className="text-body-sm text-fg-2">Simulate a failed save or a change from another editor. Changes apply to this example.</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" size="sm" aria-pressed={failureArmed} onClick={() => {
            failNext.current = !failNext.current;
            setFailureArmed(failNext.current);
          }}>Fail next save</Button>
          <Button type="button" variant="secondary" size="sm" onClick={() => {
            backend.current = { revision: backend.current.revision + 1, edges: referenceEdges };
            toast("A newer revision is available in the example.");
          }}>Simulate another save</Button>
          {saveState.kind === "failed" && <Button type="button" variant="secondary" size="sm" onClick={() => { savingHeading.current?.focus(); saver.current?.retry(); }}><Icon icon={RefreshIcon} />Retry save</Button>}
          {saveState.kind === "conflict" && <>
            <Button type="button" variant="secondary" size="sm" onClick={() => void copyLocal(saveState.local)}><Icon icon={CopyIcon} />Copy local draft</Button>
            <Button type="button" variant="secondary" size="sm" onClick={reloadSaved}>Reload saved draft</Button>
          </>}
        </div>
        <JsonView label="Saved mapping" code={json(saved)} />
      </div>
    </div>
  </section>;
}
