"use client";

import { type ReactNode, useCallback, useEffect, useId, useRef, useSyncExternalStore } from "react";
import { cn } from "../lib/cn";
import { Button } from "../ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "../ui/dialog";
import { focusBack } from "./focus-return";
import { Inspector } from "./inspector";
import { ScrollFade } from "./scroll-fade";

const DESKTOP = "(min-width: 80rem)";

function PaneDialog({ id, title, selectionLabel, children }: { id: string; title: string; selectionLabel?: string; children: ReactNode }) {
  return (
    <Dialog>
      <DialogTrigger asChild><Button id={`${id}-trigger`} data-editor-pane={id} type="button" variant="secondary">{title}</Button></DialogTrigger>
      <DialogContent data-editor-pane={id} {...(!selectionLabel ? { "aria-describedby": undefined } : {})}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {selectionLabel && <DialogDescription>{selectionLabel}</DialogDescription>}
        </DialogHeader>
        <DialogBody className="min-w-0">{children}</DialogBody>
      </DialogContent>
    </Dialog>
  );
}

export type EditorLayoutProps = {
  catalog: ReactNode;
  canvas: ReactNode;
  inspector: ReactNode;
  selectionLabel?: string;
  /** Show only the caller's canvas. The caller owns the preview and its controls. */
  readOnly?: boolean;
};

/** Content for an inline or full-screen editor. The caller owns the selection and pane contents. */
export function EditorLayout({ catalog, canvas, inspector, selectionLabel, readOnly }: EditorLayoutProps) {
  const dataPane = useId();
  const settingsPane = useId();
  const handoff = useRef<string | undefined>(undefined);
  const subscribe = useCallback((change: () => void) => {
    const query = window.matchMedia(DESKTOP);
    function onResize() {
      const pane = document.activeElement?.closest<HTMLElement>("[data-editor-pane]")?.dataset.editorPane;
      handoff.current = pane === dataPane || pane === settingsPane ? pane : undefined;
      change();
    }
    query.addEventListener("change", onResize);
    return () => query.removeEventListener("change", onResize);
  }, [dataPane, settingsPane]);
  const desktop = useSyncExternalStore(subscribe, () => window.matchMedia(DESKTOP).matches, () => false);
  useEffect(() => {
    const pane = handoff.current;
    handoff.current = undefined;
    if (!pane || readOnly) return;
    // Wait for the departing dialog's focus trap to unmount before focusing the replacement.
    const next = document.getElementById(`${pane}-${desktop ? "region" : "trigger"}`);
    if (next) focusBack(next);
  }, [desktop, readOnly]);
  const sidePanes = desktop && !readOnly;
  return (
    <div className={cn("grid h-full min-h-0 min-w-0 grid-cols-1 grid-rows-[auto_minmax(0,1fr)]",
      sidePanes && "xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_minmax(0,1fr)] xl:grid-rows-[minmax(0,1fr)]",
      readOnly && "grid-rows-[minmax(0,1fr)]")}>
      {!desktop && !readOnly && (
        <div className="flex flex-wrap items-center gap-3 border-b border-line-strong bg-sheet p-card xl:hidden">
          <PaneDialog id={dataPane} title="Data">{catalog}</PaneDialog>
          <PaneDialog id={settingsPane} title="Settings" selectionLabel={selectionLabel}>{inspector}</PaneDialog>
        </div>
      )}
      {sidePanes && (
        <div className="min-h-0 min-w-0 border-r border-line-strong bg-sheet">
          <ScrollFade id={`${dataPane}-region`} data-editor-pane={dataPane} role="region" aria-label="Data" focusable className="grid h-full content-start gap-list p-card">
            <h2 className="text-label text-fg">Data</h2>
            {catalog}
          </ScrollFade>
        </div>
      )}
      <ScrollFade role="region" aria-label="Canvas" focusable className="h-full p-card">{canvas}</ScrollFade>
      {sidePanes && (
        <div className="min-h-0 min-w-0 border-l border-line-strong bg-sheet">
          <ScrollFade id={`${settingsPane}-region`} data-editor-pane={settingsPane} role="region" aria-label="Settings" focusable className="h-full p-card">
            <Inspector title={selectionLabel ?? "Settings"}>{inspector}</Inspector>
          </ScrollFade>
        </div>
      )}
    </div>
  );
}
