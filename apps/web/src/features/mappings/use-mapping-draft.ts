"use client";

import { useEffect, useRef, useState } from "react";
import type { MappingSpec, MappingVersionDto } from "@starterkit/shared/contracts/mappings";
import { history, type HistoryState } from "@starterkit/shared/editor-history";
import { createDraftSaver, type DraftSaveState } from "@/lib/client/draft-saver";
import { api } from "@/lib/client/api";

const edits = history<MappingSpec>({ limit: 100, groupMs: 800 });
export function useMappingDraft(path: string, version: MappingVersionDto, editable: boolean) {
  const [doc, setDoc] = useState(() => edits.start(version.spec));
  const [state, setState] = useState<DraftSaveState<MappingSpec>>({ kind: "saved", revision: version.revision });
  const retained = useRef<MappingSpec | null>(null);
  const revision = useRef(version.revision);
  const readOnly = useRef(!editable);
  const writer = useRef<ReturnType<typeof createDraftSaver<MappingSpec>> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [generation, reset] = useState(0);
  useEffect(() => {
    // A rejected review can reopen the same version with a newer revision.
    if ((!editable || readOnly.current) && !retained.current) {
      revision.current = version.revision;
      setDoc(edits.start(version.spec));
    }
    readOnly.current = !editable;
  }, [editable, version.revision, version.spec]);
  useEffect(() => {
    if (!editable) return;
    let current = true;
    const saver = createDraftSaver<MappingSpec>({
      revision: revision.current,
      async save(spec, expected) {
        const saved = await api<MappingVersionDto>(path, { method: "PATCH", body: JSON.stringify({ revision: expected, spec }) });
        if (current && retained.current === spec) retained.current = null;
        return saved;
      },
      onState: (s) => {
        revision.current = s.revision;
        setState(s);
      },
    });
    writer.current = saver;
    if (retained.current) {
      saver.push(retained.current);
      timer.current = setTimeout(() => void saver.flush().catch(() => {}), 800);
    }
    return () => {
      current = false;
      clearTimeout(timer.current);
      saver.dispose();
      writer.current = null;
    };
  }, [editable, generation, path]);
  function apply(next: HistoryState<MappingSpec>) {
    if (!editable || next === doc) return;
    retained.current = next.now;
    setDoc(next);
    writer.current?.push(next.now);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void writer.current?.flush().catch(() => {}), 800);
  }
  return {
    spec: editable ? doc.now : version.spec,
    state,
    undo: () => apply(edits.undo(doc)),
    redo: () => apply(edits.redo(doc)),
    canUndo: !!doc.past.length,
    canRedo: !!doc.future.length,
    edit: (next: MappingSpec, key?: string) => {
      if (next !== doc.now) apply(edits.push(doc, next, { key, at: Date.now() }));
    },
    flush: async () => {
      await writer.current?.flush();
      return editable ? revision.current : version.revision;
    },
    retry: () => writer.current?.retry(),
    reload: async () => {
      const saved = await api<MappingVersionDto>(path);
      revision.current = saved.revision;
      retained.current = null;
      setDoc(edits.start(saved.spec));
      reset((n) => n + 1);
      return saved;
    },
  };
}
