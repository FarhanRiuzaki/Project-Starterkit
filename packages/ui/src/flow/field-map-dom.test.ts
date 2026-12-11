// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { MappingList } from "../ds/mapping-list";
import type { FieldMapProps } from "../lib/field-map";
import Canvas from "./field-map-canvas";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("the canvas and list emit the same commands, preserve field focus on redraw, and leave text Delete alone", async () => {
  for (const View of [Canvas, MappingList]) {
    const props: FieldMapProps = {
      selected: "title", onSelect: vi.fn(), onConnect: vi.fn(), onRemove: vi.fn(),
      graph: {
        sources: [{ id: "staff", label: "Staff", fields: [{ key: "first", label: "First name", type: "text" }] }],
        targets: [{ path: "title", label: "Title", type: "text", state: "unmapped", required: false }], edges: [],
      },
    };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const btn = (name: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
    try {
      await act(async () => root.render(h(View, props)));
      const target = btn("Select Title");
      target.focus();
      if (View === Canvas) {
        await act(async () => btn("Use First name").click());
        await act(async () => { target.click(); target.click(); });
      } else {
        const select = host.querySelector("select")!;
        select.value = "first";
        await act(async () => select.dispatchEvent(new Event("change", { bubbles: true })));
      }
      expect(props.onConnect).toHaveBeenCalledExactlyOnceWith("first", "title");
      await act(async () => root.render(h(View, { ...props, graph: { ...props.graph, edges: [{ sourceKey: "first", targetPath: "title" }] } })));
      expect(document.activeElement).toBe(target);
      const editor = document.createElement("input");
      target.parentElement!.append(editor);
      editor.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Delete" }));
      expect(props.onRemove).not.toHaveBeenCalled();
      target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Delete" }));
      expect(props.onRemove).toHaveBeenCalledExactlyOnceWith("title");
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  }
});

it("keeps dragged table positions on graph redraw and resets the view without editing mappings", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const props: FieldMapProps = {
    selected: null, onSelect: vi.fn(), onConnect: vi.fn(), onRemove: vi.fn(),
    graph: { sources: [{ id: "staff", label: "Staff", fields: [] }], targets: [], edges: [] },
  };
  const mouse = (el: EventTarget, type: string, clientX: number, clientY: number) => act(async () => {
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, button: 0, clientX, clientY }));
  });
  try {
    await act(async () => root.render(h(Canvas, props)));
    const node = host.querySelector<HTMLElement>('.react-flow__node[data-id="source-staff"]')!;
    const initial = node.style.transform;
    await mouse(node.querySelector("h3")!, "mousedown", 30, 30);
    await mouse(window, "mousemove", 40, 40);
    await mouse(window, "mousemove", 90, 100);
    await mouse(window, "mouseup", 90, 100);
    const dragged = node.style.transform;
    expect(dragged).not.toBe(initial);
    const updated = { ...props, graph: { ...props.graph, sources: [{ ...props.graph.sources[0]!, label: "Renamed" }] } };
    await act(async () => root.render(h(Canvas, updated)));
    expect(node.querySelector("h3")!.textContent).toBe("Renamed");
    expect(node.style.transform).toBe(dragged);
    // d3 suppresses the click immediately following a drag.
    await new Promise(resolve => setTimeout(resolve, 0));
    const reset = [...host.querySelectorAll("button")].find(button => button.textContent === "Reset layout")!;
    await act(async () => reset.click());
    expect(node.style.transform).toBe(initial);
    expect(props.onConnect).not.toHaveBeenCalled();
    expect(props.onRemove).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("keeps equivalent handles and backgrounds in separate scopes across rerenders", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const props: FieldMapProps = {
    selected: null, onSelect: vi.fn(), onConnect: vi.fn(), onRemove: vi.fn(),
    graph: {
      sources: [{ id: "staff", label: "Staff", fields: [{ key: "first", label: "First name", type: "text" }] }],
      targets: [], edges: [],
    },
  };
  const render = async (selected: string | null) => act(async () => root.render(h("div", null,
    h(Canvas, { ...props, selected }), h(Canvas, { ...props, readOnly: true }))));
  const scope = (selector: string, attr: string) => [...host.querySelectorAll(selector)].map(node => node.getAttribute(attr));
  try {
    await render(null);
    const backgrounds = scope("pattern", "id");
    const handles = scope(".react-flow__handle", "data-id");
    expect(backgrounds).toHaveLength(2);
    expect(handles).toHaveLength(2);
    expect(new Set(backgrounds).size).toBe(2);
    expect(new Set(handles).size).toBe(2);
    await render("title");
    expect(scope("pattern", "id")).toEqual(backgrounds);
    expect(scope(".react-flow__handle", "data-id")).toEqual(handles);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
