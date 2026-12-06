"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { WorkflowDetailDto } from "@starterkit/shared/contracts/workflows";
import { api, errorText } from "@/lib/client/api";
import { unsaved } from "@/lib/shared/autosave";
import { workflowDetail } from "@/lib/shared/queries";

type Save = { state: "idle" | "saving" | "saved" | "error"; at?: number; error?: string };

/** Serial writes and an explicit flush barrier before submit/discard. Failed saves never permit deletion. */
export function useWorkflowAutosave({ id, source, body, loadedBody, enabled, busy }: {
  id: string; source: string; body: string; loadedBody: string; enabled: boolean; busy: boolean;
}) {
  const qc = useQueryClient();
  const [save, setSave] = useState<Save>({ state: "idle" });
  const [saved, setSaved] = useState<{ source: string; body: string } | null>(null);
  const tail = useRef<Promise<void>>(Promise.resolve());
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = enabled && unsaved(body, saved?.source === source ? saved.body : null, loadedBody);
  const saveDraft = useCallback((payload: string): Promise<void> => {
    const next = tail.current.catch(() => {}).then(async () => {
      setSave({ state: "saving" });
      try {
        const result = await api<WorkflowDetailDto>(`/api/workflows/${encodeURIComponent(id)}/draft`, { method: "PATCH", body: payload });
        qc.setQueryData(workflowDetail(id).key, result);
        setSaved({ source, body: payload });
        setSave({ state: "saved", at: Date.now() });
      } catch (e) {
        setSave({ state: "error", error: errorText(e) });
        throw e;
      }
    });
    tail.current = next;
    return next;
  }, [id, qc, source]);
  useEffect(() => {
    if (!pending || busy) return;
    const timer = setTimeout(() => { void saveDraft(body).catch(() => {}); }, 700);
    debounce.current = timer;
    return () => clearTimeout(timer);
  }, [pending, busy, body, saveDraft]);
  const stop = useCallback(() => { if (debounce.current) clearTimeout(debounce.current); }, []);
  const settle = useCallback(() => tail.current, []);
  const reset = useCallback(() => { setSaved(null); setSave({ state: "idle" }); }, []);
  const flush = () => saveDraft(body);
  return { save, pending, stop, settle, reset, flush };
}
