"use client";

import { closestCenter, DndContext, MouseSensor, TouchSensor, useSensor, useSensors, type Modifier } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { type ReactNode, useId } from "react";
import { cn } from "../lib/cn";

const TOUCH_HOLD_MS = 250;
const vertical: Modifier = ({ transform }) => ({ ...transform, x: 0 });
const silent = () => undefined;
const announcements = { onDragStart: silent, onDragOver: silent, onDragEnd: silent, onDragCancel: silent };

export function DragList({ ids, onMove, onStart, children }: {
  ids: string[]; onMove: (id: string, target: string) => void; onStart: () => void; children: ReactNode;
}) {
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    // A long press starts touch drag so a swipe across the row can still scroll its pane.
    useSensor(TouchSensor, { activationConstraint: { delay: TOUCH_HOLD_MS, tolerance: 8 } }),
  );
  return (
    <DndContext id={useId()} sensors={sensors} collisionDetection={closestCenter} modifiers={[vertical]}
      accessibility={{ announcements }} onDragStart={onStart}
      onDragEnd={({ active, over }) => { if (over) onMove(String(active.id), String(over.id)); }}>
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>{children}</SortableContext>
    </DndContext>
  );
}

type Sortable = ReturnType<typeof useSortable>;
export type DragHandle = Pick<Sortable, "setActivatorNodeRef" | "listeners">;

export function DragRow({ id, disabled, target, className, children }: {
  id: string; disabled: boolean; target?: "before" | "after"; className: string; children: (handle: DragHandle) => ReactNode;
}) {
  const drag = useSortable({ id, disabled, transition: null });
  const { active, activeIndex, overIndex, index, isOver, isDragging, setNodeRef, transform } = drag;
  const pointerTarget = active && activeIndex !== index && isOver && overIndex >= 0 ? index < activeIndex ? "before" : "after" : undefined;
  return (
    <li ref={setNodeRef} data-drop={pointerTarget ?? target}
      style={isDragging && transform ? { transform: `translateY(${transform.y}px)` } : undefined}
      className={cn(className, isDragging && "relative z-10 shadow-overlay")}>
      {children(drag)}
    </li>
  );
}
