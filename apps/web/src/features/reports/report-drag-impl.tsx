"use client";

import {
  DndContext, DragOverlay, MouseSensor, pointerWithin, TouchSensor,
  useDraggable, useDroppable, useSensor, useSensors, type CollisionDetection, type DragMoveEvent,
} from "@dnd-kit/core";
import { useId, useLayoutEffect } from "react";
import { placement, type DragItem, type DropTarget } from "./drop-model";

import type { ReportDragNode } from "./report-drag";

const TOUCH_HOLD_MS = 250;

const collision: CollisionDetection = args => {
  if (!args.pointerCoordinates) return [];
  return pointerWithin(args).map(hit => {
    const rect = args.droppableRects.get(hit.id);
    const item = args.active.data.current as DragItem;
    return rect ? { ...hit, data: { ...hit.data, at: placement(args.pointerCoordinates!.x, rect, item.kind) } } : hit;
  });
};


export function DragRuntime({ disabled, item, nodes, onActive, onTarget, onCommit }: {
  disabled: boolean; item: DragItem | null; nodes: ReportDragNode[];
  onActive: (item: DragItem | null) => void; onTarget: (target: DropTarget | null) => void;
  onCommit: (item: DragItem, target: DropTarget) => void;
}) {
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: TOUCH_HOLD_MS, tolerance: 8 } }),
  );
  function dropTarget(e: DragMoveEvent): DropTarget | null {
    const dest = e.over?.id;
    if (typeof dest !== "string") return null;
    const item = e.active.data.current as DragItem;
    if (dest === "end") return { kind: "end" };
    if (dest === "group") return item.kind === "field" ? { kind: "group" } : null;
    if (!dest.startsWith("col:")) return null;
    const id = dest.slice(4);
    const at = e.collisions?.find(hit => hit.id === dest)?.data?.at;
    return at ? { kind: "column", id, at } : null;
  }
  function clear() { onActive(null); onTarget(null); }
  const id = useId();
  if (disabled) return null;
  return <DndContext id={id} sensors={sensors} collisionDetection={collision}
    onDragStart={e => {
      const source = e.active.data.current as DragItem;
      onActive(source);
    }}
    onDragOver={e => onTarget(dropTarget(e))} onDragMove={e => onTarget(dropTarget(e))}
    onDragCancel={clear} onDragEnd={e => {
      const dest = dropTarget(e);
      clear();
      if (dest) onCommit(e.active.data.current as DragItem, dest);
    }}>
    {nodes.map(entry => <BindNode key={entry.key} entry={entry} />)}
    <DragOverlay dropAnimation={null} style={{ pointerEvents: "none" }}>{item && <span className="inline-flex items-center rounded-ctl border border-line bg-card px-3 py-1.5 text-body-sm shadow-overlay">{item.label}</span>}</DragOverlay>
  </DndContext>;
}

function BindNode({ entry }: { entry: ReportDragNode }) {
  const drag = useDraggable({ id: entry.key, data: entry.item, disabled: !entry.item });
  const drop = useDroppable({ id: entry.target ?? entry.key, data: { columnId: entry.item?.kind === "column" ? entry.item.id : undefined }, disabled: !entry.target });
  const { setNodeRef, setActivatorNodeRef, listeners } = drag;
  const { setNodeRef: setTarget } = drop;
  useLayoutEffect(() => {
    if (entry.item) { setNodeRef(entry.node); setActivatorNodeRef(entry.handle); }
    if (entry.target) setTarget(entry.node);
    return () => { setNodeRef(null); setActivatorNodeRef(null); setTarget(null); };
  }, [entry, setNodeRef, setActivatorNodeRef, setTarget]);
  useLayoutEffect(() => {
    entry.bind(listeners);
    return () => entry.bind(undefined);
  }, [entry, listeners]);
  return null;
}
