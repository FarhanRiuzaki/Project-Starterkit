"use client";

import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
  type KeyboardEvent, type ReactNode, type SyntheticEvent } from "react";
import type { ReportDatasetDto, ReportSpec } from "@starterkit/shared/contracts/reports";
import { applyDrop, type DragItem, type DropTarget } from "./drop-model";

type Listeners = Partial<Record<"onMouseDown" | "onTouchStart" | "onKeyDown", (event: SyntheticEvent) => void>>;
export type ReportDragNode = {
  key: string; node: HTMLElement; handle: HTMLElement; item?: DragItem; target?: string;
  bind: (listeners: Listeners | undefined) => void;
};
type Runtime = typeof import("./report-drag-impl")["DragRuntime"];

const DropContext = createContext<{
  disabled: boolean; hint?: string;
  keyboard: (event: KeyboardEvent<HTMLElement>, item: DragItem) => void; cancelKeyboard: () => void;
  active: DragItem | null; target: DropTarget | null;
  register: (entry: ReportDragNode) => () => void; move: (id: string, direction: -1 | 1) => void;
}>({ disabled: true, active: null, target: null, register: () => () => {}, move: () => {}, keyboard: () => {}, cancelKeyboard: () => {} });

/** Mount the pointer sensors beside the editor, preserving the server-rendered fields and their focus. */
export function ReportDrag({ spec, dataset, disabled, onChange, onSelect, children }: {
  spec: ReportSpec; dataset: ReportDatasetDto; disabled: boolean;
  onChange: (spec: ReportSpec) => void; onSelect: (id: string) => void; children: ReactNode;
}) {
  const hint = useId();
  const [runtime, setRuntime] = useState<Runtime | null>(null);
  const [nodes, setNodes] = useState<ReportDragNode[]>([]);
  const [active, setActive] = useState<DragItem | null>(null);
  const [lift, setLift] = useState<{ item: DragItem; target: DropTarget } | null>(null);
  const [said, setSaid] = useState("");
  const [target, setTarget] = useState<DropTarget | null>(null);
  useEffect(() => {
    if (runtime || disabled) return;
    let live = true;
    import("./report-drag-impl").then(module => { if (live) setRuntime(() => module.DragRuntime); }, () => {});
    return () => { live = false; };
  }, [runtime, disabled]);
  const register = useCallback((entry: ReportDragNode) => {
    setNodes(rows => [...rows, entry]);
    return () => setNodes(rows => rows.filter(row => row !== entry));
  }, []);
  function commit(item: DragItem, target: DropTarget) {
    if (disabled) return;
    const result = applyDrop(spec, dataset.fields, item, target);
    if (result.spec === spec) return;
    onChange(result.spec);
    if (result.selected) onSelect(result.selected);
  }
  function move(id: string, direction: -1 | 1) {
    const index = spec.columns.findIndex(c => c.id === id);
    const adjacent = spec.columns[index + direction];
    if (index < 0 || !adjacent) return;
    commit({ kind: "column", id, label: spec.columns[index]!.header },
      { kind: "column", id: adjacent.id, at: direction === -1 ? "before" : "after" });
  }
  function cancelKeyboard() {
    if (lift) { setLift(null); setSaid("Move cancelled."); }
  }
  function keyboard(event: KeyboardEvent<HTMLElement>, source: DragItem) {
    if (disabled || active || event.target !== event.currentTarget) return;
    if (!lift && event.key !== " ") return;
    if (![" ", "Enter", "Escape", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    if (event.repeat && [" ", "Enter"].includes(event.key)) return;
    if (!lift) {
      setLift({ item: source, target: source.kind === "column" ? { kind: "column", id: source.id, at: "after" } : { kind: "end" } });
      setSaid(`Picked up ${source.label}.`);
      return;
    }
    if (event.key === "Escape") return cancelKeyboard();
    if (event.key === " " || event.key === "Enter") {
      commit(source, lift.target);
      setLift(null); setSaid(`Dropped ${source.label}.`);
      return;
    }
    let next: DropTarget;
    if (event.key === "ArrowUp" && source.kind === "field") {
      next = { kind: "group" };
    } else {
      const current = lift.target;
      const at = current.kind === "column" ? spec.columns.findIndex(c => c.id === current.id) : current.kind === "end" ? spec.columns.length : -1;
      const backward = ["ArrowLeft", "ArrowUp", "Home"].includes(event.key);
      const to = event.key === "Home" ? 0 : event.key === "End" ? spec.columns.length : Math.max(0, at + (backward ? -1 : 1));
      const column = spec.columns[to];
      next = column ? { kind: "column", id: column.id, at: backward ? "before" : "after" } : { kind: "end" };
    }
    setLift({ item: source, target: next });
    const name = next.kind === "column" ? spec.columns.find(c => c.id === next.id)?.header : null;
    setSaid(next.kind === "column" ? `Drop ${next.at} ${name || "column"}.` : next.kind === "group" ? "Group rows by this field." : "Drop after the last column.");
  }
  if (disabled && (active || target || lift)) { setActive(null); setTarget(null); setLift(null); }
  const Adapter = runtime;
  return <DropContext.Provider value={{ disabled, hint, target: lift?.target ?? target, active: lift?.item ?? active, keyboard, cancelKeyboard, move, register }}>
    {children}
    {!disabled && <span id={hint} className="sr-only">Press Space to pick up. Use arrow keys to choose a target. Press Space or Enter to drop, or Escape to cancel.</span>}
    <span className="sr-only" role="status">{said}</span>
    {Adapter && <Adapter disabled={disabled} item={active} nodes={nodes} onActive={setActive} onTarget={setTarget} onCommit={commit} />}
  </DropContext.Provider>;
}

function useReportNode(key: string, disabled: boolean, item?: DragItem, target?: string) {
  const { register, disabled: locked, hint, keyboard, cancelKeyboard } = useContext(DropContext);
  const [node, setNodeRef] = useState<HTMLElement | null>(null);
  const [handle, setActivatorNodeRef] = useState<HTMLElement | null>(null);
  const listeners = useRef<Listeners | undefined>(undefined);
  useLayoutEffect(() => {
    if (node && !disabled && !locked) return register({ key, node, handle: handle ?? node, item, target, bind: next => { listeners.current = next; } });
  }, [register, key, disabled, locked, node, handle, item, target]);
  return { setNodeRef, setActivatorNodeRef, attributes: { "aria-describedby": hint }, listeners: {
    onMouseDown: (event: SyntheticEvent) => listeners.current?.onMouseDown?.(event),
    onTouchStart: (event: SyntheticEvent) => listeners.current?.onTouchStart?.(event),
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => { if (item && !disabled) keyboard(event, item); },
    onBlur: cancelKeyboard,
  } };
}

export function useReportFieldDrag(key: string, label: string, disabled: boolean, special?: Extract<DragItem, { kind: "special" }>["special"]) {
  const item = useMemo<DragItem>(() => special ? { kind: "special", label, special } : { kind: "field", ref: key, label }, [special, label, key]);
  const active = useContext(DropContext).active;
  return { ...useReportNode(`${item.kind}:${key}`, disabled, item), isDragging: item.kind === "field"
    ? active?.kind === "field" && active.ref === key : active?.kind === "special" && active.special === special };
}

export function useReportColumnDrag(id: string, label: string, disabled = false) {
  const context = useContext(DropContext);
  const item = useMemo<DragItem>(() => ({ kind: "column", id, label }), [id, label]);
  const bindings = useReportNode(`column:${id}`, disabled, item, `col:${id}`);
  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (disabled || context.disabled) return;
    if (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      event.preventDefault();
      context.move(id, event.key === "ArrowLeft" ? -1 : 1);
    } else bindings.listeners.onKeyDown(event);
  }
  const placement = context.target?.kind === "column" && context.target.id === id ? context.target.at : null;
  return { ...bindings, placement, onKeyDown, isDragging: context.active?.kind === "column" && context.active.id === id };
}

export function useReportDrop(id: "end" | "group", disabled = false) {
  const { setNodeRef } = useReportNode(id, disabled, undefined, id);
  return { setNodeRef, isOver: useContext(DropContext).target?.kind === id };
}
