// @vitest-environment happy-dom
import { act, createElement as h, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { defaultReportSpec } from "@starterkit/shared/report-spec";
import { RowsBar } from "./rows-bar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const fields = [{ key: "name", label: "Name", type: "text" as const, sensitive: false }];

it("moves focus into the filter editor and returns it to an available control after apply, cancel, and remove", async () => {
  function Host() {
    const [spec, edit] = useState(() => defaultReportSpec({ key: "members", version: 1, fields }));
    return h(RowsBar, { spec, edit, fields, readOnly: false });
  }
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const click = async (text: string) => {
    const button = Array.from(host.querySelectorAll("button")).find(b => b.textContent === text);
    expect(button).toBeDefined();
    await act(() => { button!.click(); });
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  };
  try {
    await act(() => root.render(h(Host)));
    await click("Add filter");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Filter field");
    await click("Apply filter");
    expect(document.activeElement?.textContent).toBe("Name is");
    await click("Name is");
    await click("Cancel");
    expect(document.activeElement?.textContent).toBe("Name is");
    await click("Name is");
    const actions = host.querySelector<HTMLElement>('[aria-label="Filter actions"]')!;
    await act(async () => { actions.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" })); });
    const remove = () => Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(item => item.textContent === "Remove filter");
    await vi.waitFor(() => expect(remove()).toBeDefined());
    await act(() => { remove()!.click(); });
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    expect(document.activeElement?.textContent).toBe("Add filter");
  } finally {
    await act(() => root.unmount());
    host.remove();
  }
});
