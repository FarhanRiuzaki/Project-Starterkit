// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import { TooltipProvider } from "../ui/tooltip";
import { BlockedButton } from "./blocked-button";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
afterEach(async () => { await act(async () => root?.unmount()); root = null; document.body.innerHTML = ""; });
const render = async (reason: string | null) => {
  if (!root) { const el = document.createElement("div"); document.body.append(el); root = createRoot(el); }
  await act(async () => root!.render(h(TooltipProvider, null, h("div", null, h("input", { "aria-label": "Name" }), h(BlockedButton, { reason, type: "submit" }, "Save profile")))));
  return document.querySelector("button")!;
};

/** A reason that comes or goes renders a new button; focus moves with it (W2-9 B1: Profile after a save). */
it("keeps focus on the button when its reason comes or goes", async () => {
  (await render(null)).focus();
  expect(document.activeElement?.textContent).toBe("Save profile");
  const blocked = await render("Change a field to save.");
  expect(blocked.getAttribute("aria-disabled")).toBe("true");
  expect(document.activeElement).toBe(blocked);
  const free = await render(null);
  expect(document.activeElement).toBe(free);
});

it("leaves focus alone when the button did not have it", async () => {
  await render(null);
  const input = document.querySelector("input")!;
  input.focus();
  await render("Change a field to save.");
  expect(document.activeElement).toBe(input);
});
