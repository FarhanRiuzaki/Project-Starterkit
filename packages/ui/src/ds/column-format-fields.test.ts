// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { ColumnFormat } from "../lib/column-format";
import { ColumnFormatFields } from "./column-format-fields";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;
const onChange = vi.fn();
const number: ColumnFormat = { kind: "number", decimals: 2, thousands: ",", negative: "minus", prefix: "", suffix: "" };

async function render(value: ColumnFormat, sample: number | string, disabled = false) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(h(ColumnFormatFields, { value, sample, disabled, onChange })));
}
function decimals() {
  const label = [...document.querySelectorAll("label")].find(el => el.textContent === "Decimals")!;
  return document.getElementById(label.htmlFor) as HTMLInputElement;
}
const changeInput = (input: HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});

afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  onChange.mockClear();
});

it("previews a fixed decimal with grouping and trailing zeroes", async () => {
  await render(number, -1234.5);
  expect(document.body.textContent).toContain("Looks like -1,234.50");
});

it("previews the selected date pattern from a date-only value", async () => {
  await render({ kind: "date", pattern: "dd/MM/yyyy" }, "2026-11-05");
  expect(document.body.textContent).toContain("Looks like 05/11/2026");
});

it("previews letter case", async () => {
  await render({ kind: "text", case: "upper" }, "Sample name");
  expect(document.body.textContent).toContain("Looks like SAMPLE NAME");
});

it("keeps blank decimals as an edit without emitting zero or NaN", async () => {
  await render(number, 1234.5);
  const input = decimals();
  input.focus();
  await changeInput(input, "");
  expect(input.value).toBe("");
  expect(onChange).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("Looks like 1,234.50");
  await act(async () => input.blur());
  expect(input.value).toBe("2");
});

it("accepts an explicit zero as a decimal count", async () => {
  await render(number, 1234.5);
  await changeInput(decimals(), "0");
  expect(onChange).toHaveBeenCalledExactlyOnceWith({ ...number, decimals: 0 });
});

it("disables the native format fields while retaining their example", async () => {
  await render(number, 1234.5, true);
  expect(document.querySelector("fieldset")?.disabled).toBe(true);
  expect(document.body.textContent).toContain("Looks like 1,234.50");
});
