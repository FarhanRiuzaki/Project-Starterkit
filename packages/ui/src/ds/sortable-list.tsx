"use client";

import { type KeyboardEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { cn } from "../lib/cn";
import { formatNumber } from "../lib/format";
import { Button } from "../ui/button";
import { Icon } from "../ui/icon";
import { ArrowDownIcon, ArrowUpIcon, DragHandleIcon } from "../ui/icons";
import type { DragHandle } from "./sortable-list-impl";

type DragModule = typeof import("./sortable-list-impl");
type Lift = { id: string; target: string };
type MoveControl = "handle" | "up" | "down";

const ROW = "grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-md border border-line bg-card p-2";
const TARGET_STYLE = "relative before:pointer-events-none before:absolute before:inset-x-2 before:h-0.5 before:rounded-full before:bg-primary not-data-[drop]:before:hidden data-[drop=before]:before:top-0 data-[drop=after]:before:bottom-0";
const CONTROL_STYLE = "pointer-coarse:size-(--touch-min) aria-disabled:cursor-default aria-disabled:opacity-40";

function rememberFocus(list: HTMLOListElement | null) {
  const focused = document.activeElement;
  if (!(focused instanceof HTMLElement) || !list?.contains(focused)) return null;
  const path: number[] = [];
  for (let node: Element = focused; node !== list; node = node.parentElement!) {
    path.unshift(Array.from(node.parentElement!.children).indexOf(node));
  }
  const caret = focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement
    ? [focused.selectionStart, focused.selectionEnd] as const : null;
  return (next: HTMLOListElement | null) => {
    const node = path.reduce<Element | null>((parent, index) => parent?.children[index] ?? null, next);
    if (!(node instanceof HTMLElement)) return;
    node.focus();
    if (caret?.[0] != null && (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement)) node.setSelectionRange(...caret);
  };
}

export type SortableListProps<T> = {
  items: readonly T[];
  /** A unique ID that stays with the same item after a reorder. */
  getKey: (item: T) => string;
  onReorder: (ids: string[]) => void;
  renderItem: (item: T) => ReactNode;
  disabled?: boolean;
};

/** Drag, keyboard and move buttons share a single ID-based reorder callback. Items remain controlled by the caller. */
export function SortableList<T>({ items, getKey, onReorder, renderItem, disabled }: SortableListProps<T>) {
  const [drag, setDrag] = useState<DragModule | null>(null);
  const [lift, setLift] = useState<Lift | null>(null);
  const [said, setSaid] = useState("");
  const list = useRef<HTMLOListElement>(null);
  const restore = useRef<ReturnType<typeof rememberFocus>>(null);
  const moved = useRef<{ id: string; at: number; control: MoveControl } | null>(null);
  const hint = useId();
  const ids = items.map(getKey);
  const canMove = !disabled && ids.length > 1;
  const active = canMove && lift && ids.includes(lift.id) && ids.includes(lift.target) ? lift : null;
  if (lift && !active) setLift(null);
  const activeIndex = active ? ids.indexOf(active.id) : -1;
  const liftedId = active?.id;

  useEffect(() => {
    if (!canMove || drag) return;
    let current = true;
    // Rows and button/keyboard moves stay usable while the pointer chunk loads or if it fails.
    import("./sortable-list-impl").then(module => {
      if (!current) return;
      restore.current = rememberFocus(list.current);
      setDrag(module);
    }, () => undefined);
    return () => { current = false; };
  }, [canMove, drag]);
  useEffect(() => {
    if (liftedId === undefined) return;
    // Radix dismisses dialogs in the document capture phase. A lifted handle gets Escape first.
    function cancel(event: globalThis.KeyboardEvent) {
      const target = event.target;
      if (event.key !== "Escape" || !(target instanceof HTMLElement) || !list.current?.contains(target)
        || !target.matches('[data-sort-control="handle"][aria-pressed="true"]')) return;
      event.preventDefault();
      event.stopPropagation();
      setLift(null);
      setSaid("Move cancelled.");
    }
    window.addEventListener("keydown", cancel, true);
    return () => window.removeEventListener("keydown", cancel, true);
  }, [liftedId]);
  useLayoutEffect(() => {
    restore.current?.(list.current);
    restore.current = null;
  }, [drag]);
  useLayoutEffect(() => {
    const pending = moved.current;
    if (!pending || ids[pending.at] !== pending.id) return;
    moved.current = null;
    list.current?.children[pending.at]?.querySelector<HTMLButtonElement>(`[data-sort-control="${pending.control}"]`)?.focus();
  });

  const position = (index: number) => `Position ${formatNumber(index + 1)} of ${formatNumber(ids.length)}.`;

  function move(id: string, target: string | undefined, control?: MoveControl) {
    const from = ids.indexOf(id);
    const to = target === undefined ? -1 : ids.indexOf(target);
    if (!canMove || from < 0 || to < 0 || from === to) return;
    const order = [...ids];
    order.splice(from, 1);
    order.splice(to, 0, id);
    if (control) moved.current = { id, at: to, control };
    setLift(null);
    setSaid(`Item moved. ${position(to)}`);
    onReorder(order);
  }

  function liftOrDrop(id: string) {
    if (active?.id === id) {
      setLift(null);
      if (active.target === id) setSaid(`Item dropped. ${position(ids.indexOf(id))}`);
      else move(id, active.target, "handle");
      return;
    }
    setLift({ id, target: id });
    setSaid(`Item picked up. ${position(ids.indexOf(id))}`);
  }

  function onKey(event: KeyboardEvent, id: string) {
    const { key } = event;
    if (key === " " || key === "Enter") {
      event.preventDefault();
      if (!event.repeat) liftOrDrop(id);
      return;
    }
    if (active?.id !== id) return;
    const at = ids.indexOf(active.target);
    const to = key === "Home" ? 0 : key === "End" ? ids.length - 1
      : key === "ArrowUp" ? Math.max(0, at - 1) : key === "ArrowDown" ? Math.min(ids.length - 1, at + 1) : undefined;
    if (to === undefined) return;
    event.preventDefault();
    if (at !== to) {
      setLift({ id, target: ids[to]! });
      setSaid(`Drop target. ${position(to)}`);
    }
  }

  const rows = (
    <ol ref={list} role="list" aria-label="Items in order" className="grid min-w-0 gap-2">
      {items.map((item, index) => {
        const id = ids[index]!;
        const target = active?.target === id && activeIndex !== index ? (index < activeIndex ? "before" : "after") : undefined;
        const number = formatNumber(index + 1);
        const rowClass = cn(ROW, TARGET_STYLE, active?.id === id && "bg-primary-soft");
        const content = (handle?: DragHandle) => (
          <>
            <div className="min-w-0">{renderItem(item)}</div>
            {canMove && (
              <div className="flex items-center gap-1">
                <Button ref={handle?.setActivatorNodeRef} {...handle?.listeners} type="button" variant="ghost" size="icon-sm"
                  data-sort-control="handle" aria-label={`Reorder item ${number}`} aria-describedby={hint} aria-pressed={active?.id === id}
                  className={cn(CONTROL_STYLE, "cursor-grab active:cursor-grabbing")} onKeyDown={event => onKey(event, id)}
                  onBlur={() => setLift(held => held?.id === id ? null : held)}
                  onClick={event => { if (event.detail === 0) liftOrDrop(id); }}>
                  <Icon icon={DragHandleIcon} />
                </Button>
                <Button type="button" variant="ghost" size="icon-sm" className={CONTROL_STYLE} data-sort-control="up"
                  aria-disabled={index === 0} aria-label={`Move item ${number} up`} onClick={() => move(id, ids[index - 1], "up")}>
                  <Icon icon={ArrowUpIcon} />
                </Button>
                <Button type="button" variant="ghost" size="icon-sm" className={CONTROL_STYLE} data-sort-control="down"
                  aria-disabled={index === ids.length - 1} aria-label={`Move item ${number} down`} onClick={() => move(id, ids[index + 1], "down")}>
                  <Icon icon={ArrowDownIcon} />
                </Button>
              </div>
            )}
          </>
        );
        return drag
          ? <drag.DragRow key={id} id={id} disabled={!canMove} target={target} className={rowClass}>{content}</drag.DragRow>
          : <li key={id} data-drop={target} className={rowClass}>{content()}</li>;
      })}
    </ol>
  );

  return (
    <div className="min-w-0">
      {canMove && <span id={hint} hidden>Press Space or Enter to pick up an item, Up or Down to move it, Space or Enter to drop it, or Escape to cancel.</span>}
      {drag ? <drag.DragList ids={ids} onStart={() => setLift(null)} onMove={move}>{rows}</drag.DragList> : rows}
      <span data-slot="sortable-status" role="status" className="sr-only">{said}</span>
    </div>
  );
}
