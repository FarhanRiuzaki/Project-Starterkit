// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { FieldMappingExample } from "./field-mapping-example";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("undo restores a mapping removed on the canvas when the list opens again", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const source = () => host.querySelector<HTMLSelectElement>('select[aria-label="Source for Display name"]')!;
  const button = (name: string) => [...host.querySelectorAll("button")].find(el => el.textContent === name)!;
  try {
    await act(async () => root.render(h(FieldMappingExample)));
    source().value = "staff.name";
    await act(async () => source().dispatchEvent(new Event("change", { bubbles: true })));
    await act(async () => button("Canvas").click());
    await act(async () => { await vi.dynamicImportSettled(); });
    const target = host.querySelector<HTMLButtonElement>('button[aria-label="Select Display name"]')!;
    expect(target.getAttribute("aria-pressed")).toBe("true");
    await act(async () => target.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })));
    await act(async () => button("List").click());
    expect(source().value).toBe("");
    await act(async () => button("Undo").click());
    expect(source().value).toBe("staff.name");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
