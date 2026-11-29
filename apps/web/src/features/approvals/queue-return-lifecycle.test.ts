// @vitest-environment happy-dom
import { act, createElement as h, type RefObject, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { PagePresence } from "@starterkit/ui/motion";
import { useLeaveMark, useQueueReturn } from "./queue-return";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("next/navigation", () => ({ usePathname: () => "/approvals" }));
let root: Root | undefined;
const rows = [{ id: "one" }];
function Queue({ element }: { element: RefObject<HTMLElement | null> }) {
  useQueueReturn(true, rows, element);
  return null;
}
afterEach(async () => { await act(async () => root?.unmount()); vi.useRealTimers(); vi.unstubAllGlobals(); document.body.innerHTML = ""; });

it("arms Back as soon as the request commits, before passive effects run", async () => {
  let stored: string | null = JSON.stringify({ requestId: "one", url: "/approvals?mine=1", rowId: "one", ids: ["one"] });
  vi.stubGlobal("sessionStorage", { getItem: () => stored, setItem: (_key: string, value: string) => { stored = value; }, removeItem: () => { stored = null; } });
  vi.stubGlobal("location", { pathname: "/approvals", search: "?mine=1" });
  function Request() {
    useLeaveMark("one");
    useLayoutEffect(() => { window.dispatchEvent(new PopStateEvent("popstate")); }, []);
    return null;
  }
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(h(Request)));
  expect(JSON.parse(stored!)).toMatchObject({ leaving: true, back: true });
});

it("keeps the return when Next unmounts the request before its popstate listener runs", async () => {
  let stored: string | null = JSON.stringify({ requestId: "one", url: "/approvals?mine=1", rowId: "one", ids: ["one"] });
  vi.stubGlobal("sessionStorage", { getItem: () => stored, setItem: (_key: string, value: string) => { stored = value; }, removeItem: () => { stored = null; } });
  const address = { pathname: "/approvals/one", search: "" };
  vi.stubGlobal("location", address);
  function Request() { useLeaveMark("one"); return null; }
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(h(Request)));
  address.pathname = "/approvals"; address.search = "?mine=1";
  await act(async () => root!.unmount());
  root = undefined;
  expect(JSON.parse(stored!)).toMatchObject({ leaving: true, back: true });
});

it("restores focus on re-entry when the retained queue's frozen pathname and rows did not change", async () => {
  vi.useFakeTimers();
  let stored: string | null = null;
  vi.stubGlobal("sessionStorage", { getItem: () => stored, setItem: (_key: string, value: string) => { stored = value; }, removeItem: () => { stored = null; } });
  vi.stubGlobal("location", { pathname: "/approvals", search: "?mine=1" });
  const container = document.body.appendChild(document.createElement("div"));
  container.innerHTML = '<table><tbody><tr data-key="one"><td><a href="/approvals/one">One</a></td></tr></tbody></table>';
  const element = { current: container };
  root = createRoot(document.body.appendChild(document.createElement("div")));
  const render = (present: boolean) => act(async () => root!.render(h(PagePresence.Provider, { value: present }, h(Queue, { element }))));
  await render(true);
  await act(async () => vi.runOnlyPendingTimers());
  await render(false);
  stored = JSON.stringify({ url: "/approvals?mine=1", rowId: "one", ids: ["one"], leaving: true, back: true });
  await render(true);
  await act(async () => vi.runOnlyPendingTimers());
  expect(document.activeElement).toBe(container.querySelector("a"));
  expect(stored).toBeNull();
});

it("waits for a settled row to replace the minimum-duration skeleton instead of consuming the return at the heading", async () => {
  vi.useFakeTimers();
  let stored: string | null = JSON.stringify({ url: "/approvals?mine=1", rowId: "one", ids: ["one"], leaving: true, back: true });
  vi.stubGlobal("sessionStorage", { getItem: () => stored, removeItem: () => { stored = null; } });
  vi.stubGlobal("location", { pathname: "/approvals", search: "?mine=1" });
  const container = document.body.appendChild(document.createElement("div"));
  container.innerHTML = '<div data-slot="page-header"><h1 tabindex="-1">Approvals</h1></div>';
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(h(Queue, { element: { current: container } })));
  await act(async () => vi.advanceTimersByTime(100));
  expect(stored).not.toBeNull();
  expect(document.activeElement).not.toBe(container.querySelector("h1"));
  container.insertAdjacentHTML("beforeend", '<table><tbody><tr data-key="one"><td><a href="/approvals/one">One</a></td></tr></tbody></table>');
  await act(async () => vi.advanceTimersByTime(20));
  expect(document.activeElement).toBe(container.querySelector("a"));
  expect(stored).toBeNull();
});
