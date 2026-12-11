"use client";

import { closestCenter, DndContext, MouseSensor, TouchSensor, useSensor, useSensors, type Modifier } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { type RefObject, useEffect, useId, useLayoutEffect, useRef } from "react";

const TOUCH_HOLD_MS = 250;
const vertical: Modifier = ({ transform }) => ({ ...transform, x: 0 });
const silent = () => undefined;
const announcements = { onDragStart: silent, onDragOver: silent, onDragEnd: silent, onDragCancel: silent };

export type DragListeners = ReturnType<typeof useSortable>["listeners"];
type Bindings = {
  list: RefObject<HTMLOListElement | null>;
  activators: RefObject<Map<string, DragListeners>>;
  disabled: boolean;
};

export function DragList({ ids, list, activators, disabled, onMove, onStart }: Bindings & {
  ids: string[]; onMove: (id: string, target: string) => void; onStart: () => void;
}) {
  const activeSensor = useRef(false);
  useEffect(() => {
    const view = list.current?.ownerDocument.defaultView;
    function guardEscape(event: KeyboardEvent) {
      // Radix checks defaultPrevented during document capture. The sensor receives Escape in the bubble phase.
      if (activeSensor.current && event.key === "Escape") event.preventDefault();
    }
    view?.addEventListener("keydown", guardEscape, true);
    return () => view?.removeEventListener("keydown", guardEscape, true);
  }, [list]);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    // A long press starts touch drag so a swipe across the row can still scroll its pane.
    useSensor(TouchSensor, { activationConstraint: { delay: TOUCH_HOLD_MS, tolerance: 8 } }),
  );
  return (
    <DndContext id={useId()} sensors={sensors} collisionDetection={closestCenter} modifiers={[vertical]}
      accessibility={{ announcements }}
      onDragStart={() => { activeSensor.current = true; onStart(); }}
      onDragCancel={() => { activeSensor.current = false; }}
      onDragEnd={({ active, over }) => {
        activeSensor.current = false;
        if (over) onMove(String(active.id), String(over.id));
      }}>
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        {ids.map((id, index) => <DragRow key={id} id={id} rowIndex={index} list={list} activators={activators} disabled={disabled} />)}
      </SortableContext>
    </DndContext>
  );
}

/** Register the existing keyed row and handle with dnd-kit. The lightweight list owns their DOM and content. */
function DragRow({ id, rowIndex, list, activators, disabled }: Bindings & { id: string; rowIndex: number }) {
  const { active, activeIndex, index, isOver, isDragging, listeners, setActivatorNodeRef, setNodeRef, transform } =
    useSortable({ id, disabled, transition: null });
  const node = useRef<HTMLLIElement | null>(null);
  const target = active && activeIndex !== index && isOver ? (index < activeIndex ? "before" : "after") : undefined;
  const offset = isDragging ? transform?.y : undefined;

  useLayoutEffect(() => {
    const row = list.current?.children[rowIndex];
    if (!(row instanceof HTMLLIElement)) return;
    node.current = row;
    setNodeRef(row);
    setActivatorNodeRef(row.querySelector('[data-sort-control="handle"]'));
    return () => {
      node.current = null;
      setNodeRef(null);
      setActivatorNodeRef(null);
    };
  }, [list, rowIndex, disabled, setNodeRef, setActivatorNodeRef]);

  useLayoutEffect(() => {
    const bound = activators.current;
    if (!disabled && listeners) bound.set(id, listeners);
    return () => { bound.delete(id); };
  }, [activators, disabled, id, listeners]);

  useLayoutEffect(() => {
    const row = node.current;
    if (!row) return;
    if (target) row.dataset.pointerDrop = target;
    if (offset !== undefined) {
      row.style.transform = `translateY(${offset}px)`;
      row.dataset.pointerDragging = "";
    }
    return () => {
      if (target) delete row.dataset.pointerDrop;
      if (offset !== undefined) {
        row.style.removeProperty("transform");
        delete row.dataset.pointerDragging;
      }
    };
  }, [rowIndex, target, offset]);

  return null;
}
