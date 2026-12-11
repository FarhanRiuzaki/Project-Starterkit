// @vitest-environment happy-dom
import { act, createElement as h, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { Dialog, DialogContent, DialogTitle } from "../ui/dialog";
import { SortableList } from "./sortable-list";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const items = [{ id: "a", name: "Alpha" }, { id: "b", name: "Beta" }, { id: "c", name: "Gamma" }];
const reordered = vi.fn();
let root: Root | undefined;
function Harness({ disabled }: { disabled?: boolean }) {
  const [order, setOrder] = useState(items.map(item => item.id));
  return h(SortableList<(typeof items)[number]>, {
    items: order.map(id => items.find(item => item.id === id)!),
    getKey: item => item.id,
    renderItem: item => h("span", {}, item.name),
    onReorder: ids => { reordered(ids); setOrder(ids); },
    disabled,
  });
}

async function render(disabled = false, insideDialog = false) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const list = h(Harness, { disabled });
  await act(async () => root!.render(insideDialog
    ? h(Dialog, { defaultOpen: true }, h(DialogContent, { "aria-describedby": undefined },
      h(DialogTitle, {}, "Arrange items"), list))
    : list));
  await act(async () => { await vi.dynamicImportSettled(); });
}
const button = (label: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const press = (el: HTMLElement, key: string) => act(async () => {
  el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
});
const order = () => [...document.querySelectorAll("ol > li > :first-child")].map(el => el.textContent);
const mouse = (target: EventTarget, type: string, clientY: number) => act(async () => {
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY }));
});

afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  reordered.mockClear();
  vi.restoreAllMocks();
});

it("commits the lifted row on Space and leaves focus on the same item", async () => {
  await render();
  const handle = button("Reorder item 1");
  handle.focus();
  await press(handle, " ");
  await press(handle, "ArrowDown");
  expect(reordered).not.toHaveBeenCalled();
  await press(handle, " ");
  expect(reordered).toHaveBeenCalledExactlyOnceWith(["b", "a", "c"]);
  expect(order()).toEqual(["Beta", "Alpha", "Gamma"]);
  expect(document.activeElement).toBe(button("Reorder item 2"));
  expect(document.querySelector('[data-slot="sortable-status"]')?.textContent).toContain("Position 2 of 3");
});

it("cancels a keyboard move with Escape without changing order", async () => {
  await render();
  const handle = button("Reorder item 1");
  await press(handle, "Enter");
  await press(handle, "End");
  await press(handle, "Escape");
  expect(reordered).not.toHaveBeenCalled();
  expect(order()).toEqual(["Alpha", "Beta", "Gamma"]);
  expect(document.querySelector('[data-slot="sortable-status"]')?.textContent).toContain("cancelled");
});

it("Escape cancels the lifted item before dismissing its containing dialog", async () => {
  await render(false, true);
  const handle = button("Reorder item 1");
  handle.focus();
  await press(handle, " ");
  await press(handle, "ArrowDown");
  await press(handle, "Escape");
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  expect(document.querySelector("li[data-drop]")).toBeNull();
  await press(handle, "Escape");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it("moves by an explicit button and does not move beyond the first row", async () => {
  await render();
  await act(async () => button("Move item 1 up").click());
  expect(reordered).not.toHaveBeenCalled();
  await act(async () => button("Move item 1 down").click());
  expect(reordered).toHaveBeenCalledExactlyOnceWith(["b", "a", "c"]);
  expect(order()).toEqual(["Beta", "Alpha", "Gamma"]);
});

it("a mouse drop on the second row emits the same ID order as the move-down button", async () => {
  await render();
  for (const [index, row] of [...document.querySelectorAll("ol > li")].entries()) {
    vi.spyOn(row, "getBoundingClientRect").mockReturnValue(new DOMRect(0, index * 50, 250, 40));
  }
  await mouse(button("Reorder item 1"), "mousedown", 20);
  await mouse(document, "mousemove", 28);
  await mouse(document, "mousemove", 70);
  await mouse(document, "mouseup", 70);
  expect(reordered).toHaveBeenCalledExactlyOnceWith(["b", "a", "c"]);
  expect(order()).toEqual(["Beta", "Alpha", "Gamma"]);
});

it("keeps the rows visible without movement controls when disabled", async () => {
  await render(true);
  expect(order()).toEqual(["Alpha", "Beta", "Gamma"]);
  expect(document.querySelector("ol button")).toBeNull();
});
