// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Button } from "./button";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(async () => { await act(async () => root?.unmount()); root = null; document.body.innerHTML = ""; });

/** A form with a text field and a submit Button; `pending` as given. */
async function form(pending: boolean | undefined, onSubmit = vi.fn(), onClick = vi.fn()) {
  const el = document.createElement("div");
  document.body.append(el);
  root ??= createRoot(el);
  await act(async () => root!.render(h("form", { onSubmit: (e: Event) => { e.preventDefault(); onSubmit(); } },
    h("input", { "aria-label": "Name" }), h(Button, { type: "submit", pending, onClick }, "Save"))));
  return { button: document.querySelector("button")!, input: document.querySelector("input")!, onSubmit, onClick };
}

/** WCAG 2.4.3 (P5b): a dialog's submit while its request runs keeps focus; the native disabled would drop it to the body. */
describe("Button pending", () => {
  it("keeps focus while pending: aria-disabled and aria-busy, drawn at 0.4, never the native disabled", async () => {
    const { button } = await form(false);
    button.focus();
    await form(true);
    expect(button.disabled).toBe(false);
    expect(document.activeElement).toBe(button);
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.className.split(" ")).toContain("opacity-40");
  });
  it("ignores a press while pending: no click handler, no submit", async () => {
    const { button, onSubmit, onClick } = await form(true);
    await act(async () => button.click());
    expect(onClick).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });
  it("given and not pending: a press runs, submits, and moves focus onto the button (Enter in a field the busy form disables)", async () => {
    const { button, input, onSubmit, onClick } = await form(false);
    input.focus();
    await act(async () => button.click());
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(button);
    expect(button.hasAttribute("aria-disabled")).toBe(false);
  });
  it("not given: the button is as before (no aria state, focus left where it was)", async () => {
    const { button, input, onSubmit } = await form(undefined);
    input.focus();
    await act(async () => button.click());
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(input);
    expect(button.hasAttribute("aria-disabled") || button.hasAttribute("aria-busy")).toBe(false);
  });
});
