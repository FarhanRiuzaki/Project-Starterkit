// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createPortal } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { MappingList, type MappingListProps } from "./mapping-list";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
const props: MappingListProps = {
  graph: {
    sources: [{ id: "staff", label: "Staff", fields: [{ key: "first", label: "First name", type: "text" }] }],
    targets: [{ path: "name", label: "Name", required: true, type: "text", state: "mapped" },
      { path: "other", label: "Other", required: false, type: "text", state: "unmapped" }],
    edges: [{ sourceKey: "first", targetPath: "name" }],
  },
  selected: "name", onSelect: vi.fn(), onConnect: vi.fn(), onRemove: vi.fn(),
};
async function mount(extra: Partial<MappingListProps> = {}) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(h(MappingList, { ...props, ...extra })));
}
const button = (name: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
const del = (el: Element) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }));
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  vi.clearAllMocks();
});

it("emits a stable source key and path from a caller-provided editor", async () => {
  await mount({ renderSourceEditor: (target, connect) => h("button", { onClick: () => connect("first"), "aria-label": `Use first for ${target.path}` }) });
  button("Use first for other").click();
  button("Use first for name").click();
  button("Select Other").click();
  expect(props.onConnect).toHaveBeenCalledExactlyOnceWith("first", "other");
  expect(props.onSelect).toHaveBeenCalledWith("other");
});

it("removes only the selected mapping and leaves text editing alone", async () => {
  await mount({ renderSourceEditor: () => h("div", {}, h("input"), h("textarea"), h("select"), h("div", {contentEditable:true}, h("span"))) });
  for (const elem of document.querySelectorAll("input,textarea,select,[contenteditable] span")) del(elem);
  expect(props.onRemove).not.toHaveBeenCalled();
  del(button("Select Name"));
  expect(props.onRemove).toHaveBeenCalledExactlyOnceWith("name");
  button("Remove mapping for Name").click();
  expect(props.onRemove).toHaveBeenCalledTimes(2);
});

it("leaves Delete inside the source editor portal and removes from a focused target in the list", async () => {
  await mount({ renderSourceEditor: target => target.path === "name" && createPortal(
    h("button", { "aria-label": "Choose source in dialog" }, "Choose source"), document.body,
  ) });
  const editor = button("Choose source in dialog");
  editor.focus();
  expect(del(editor)).toBe(true);
  expect(props.onRemove).not.toHaveBeenCalled();
  const target = button("Select Name");
  target.focus();
  expect(del(target)).toBe(false);
  expect(props.onRemove).toHaveBeenCalledExactlyOnceWith("name");
});

it("keeps the focused target mounted when labels, order or selection change", async () => {
  await mount();
  const target = button("Select Name");
  target.focus();
  await act(async () => root.render(h(MappingList, { ...props, selected: "other", graph: { ...props.graph, targets: [...props.graph.targets].reverse() } })));
  expect(document.activeElement).toBe(target);
  expect(button("Select Name")).toBe(target);
});

it("shows sources and selection as text in read-only mode", async () => {
  await mount({ readOnly: true });
  expect(document.body.textContent).toContain("First name");
  expect(document.body.textContent).toContain("Selected");
  expect(document.querySelector("select")).toBeNull();
  expect(button("Remove mapping for Name")).toBeNull();
});

it("keeps a source editor usable on browsers without Map.groupBy", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(Map, "groupBy")!;
  Object.defineProperty(Map, "groupBy", { ...descriptor, value: undefined });
  try {
    await mount();
    expect(document.querySelector('select[aria-label="Source for Name"]')).not.toBeNull();
  } finally {
    Object.defineProperty(Map, "groupBy", descriptor);
  }
});

it("selects the field edited from the list and transfers focus when its remove action disappears", async () => {
  await mount();
  const select = document.querySelector<HTMLSelectElement>('select[aria-label="Source for Other"]')!;
  select.value = "first";
  await act(async () => select.dispatchEvent(new Event("change", { bubbles: true })));
  expect(props.onSelect).toHaveBeenCalledWith("other");
  const remove = button("Remove mapping for Name");
  remove.focus();
  await act(async () => remove.click());
  await act(async () => root.render(h(MappingList, { ...props, graph: {
    ...props.graph, targets: props.graph.targets.map(target => ({ ...target, state: "unmapped" as const })), edges: [],
  } })));
  expect(document.activeElement).toBe(button("Select Name"));
});

it("moves focus to the surviving target when Delete removes the focused Remove button", async () => {
  await mount();
  const remove = button("Remove mapping for Name");
  remove.focus();
  await act(async () => del(remove));
  expect(props.onRemove).toHaveBeenCalledExactlyOnceWith("name");
  await act(async () => root.render(h(MappingList, { ...props, graph: {
    ...props.graph, targets: props.graph.targets.map(target => ({ ...target, state: "unmapped" as const })), edges: [],
  } })));
  expect(document.activeElement).toBe(button("Select Name"));
});
