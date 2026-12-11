// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { EditorLayout } from "./editor-layout";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;
let media: EventTarget & { matches: boolean };
const slots = {
  catalog: h("button", {}, "Add amount"),
  canvas: h("p", {}, "Sample results"),
  inspector: h("label", {}, "Heading", h("input")),
  selectionLabel: "Amount",
};

async function render(desktop: boolean, readOnly = false) {
  media = Object.assign(new EventTarget(), { matches: desktop });
  vi.spyOn(window, "matchMedia").mockReturnValue(media as MediaQueryList);
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(h(EditorLayout, { ...slots, readOnly })));
}

async function resize(desktop: boolean) {
  await act(async () => {
    media.matches = desktop;
    media.dispatchEvent(new Event("change"));
  });
}

function trigger(name: string) {
  return [...document.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === name)!;
}
function regions() {
  return [...document.querySelectorAll('[role="region"]')].map(region => region.getAttribute("aria-label"));
}

afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

it("gives the three desktop panes names and mounts one inspector", async () => {
  await render(true);
  expect(regions()).toEqual(["Data", "Canvas", "Settings"]);
  expect(document.querySelectorAll("input")).toHaveLength(1);
  expect(document.querySelector('[aria-label="Settings"]')?.textContent).toContain("Amount");
  expect(trigger("Settings")).toBeUndefined();
});

it("opens each narrow pane only through its own named dialog", async () => {
  await render(false);
  expect(regions()).toEqual(["Canvas"]);
  expect(document.querySelector("input")).toBeNull();
  const settings = trigger("Settings");
  settings.focus();
  await act(async () => settings.click());
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(document.getElementById(dialog.getAttribute("aria-labelledby")!)?.textContent).toBe("Settings");
  expect(dialog.textContent).toContain("Amount");
  expect(document.querySelectorAll("input")).toHaveLength(1);
  const close = dialog.querySelector<HTMLButtonElement>('[data-slot="dialog-close"]')!;
  await act(async () => close.click());
  await vi.waitFor(() => expect(document.activeElement).toBe(settings));
  expect(document.querySelector("input")).toBeNull();

  await act(async () => trigger("Data").click());
  const data = document.querySelector('[role="dialog"]')!;
  expect(document.getElementById(data.getAttribute("aria-labelledby")!)?.textContent).toBe("Data");
  expect(data.textContent).toContain("Add amount");
  expect(document.querySelector("input")).toBeNull();
});

it("hands focus from the desktop inspector to the Settings trigger on a narrower viewport", async () => {
  await render(true);
  document.querySelector("input")!.focus();
  await resize(false);
  expect(document.activeElement).toBe(trigger("Settings"));
  expect(document.querySelector("input")).toBeNull();
});

it("hands focus from an open Settings dialog to the desktop inspector", async () => {
  await render(false);
  await act(async () => trigger("Settings").click());
  document.querySelector("input")!.focus();
  await resize(true);
  const settings = document.querySelector('[role="region"][aria-label="Settings"]');
  expect(document.activeElement).toBe(settings);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it.each([false, true])("read-only shows just the canvas at desktop=%s", async desktop => {
  await render(desktop, true);
  expect(regions()).toEqual(["Canvas"]);
  expect(document.body.textContent).toBe("Sample results");
  expect(document.querySelector("button, input")).toBeNull();
});
