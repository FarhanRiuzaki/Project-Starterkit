// @vitest-environment happy-dom
import { act, createElement as h, useContext } from "react";
import { createRoot, type Root } from "react-dom/client";
import { PathnameContext, SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { afterEach, expect, it, vi } from "vitest";
import { kit } from "./framer";
import { PagePresence } from "./layer";

const presence = vi.hoisted(() => ({ present: true }));
vi.mock("motion/react", () => ({
  animate: vi.fn(), domMax: {}, m: { div: "div" },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => children,
  LazyMotion: ({ children }: { children: React.ReactNode }) => children,
  MotionConfig: ({ children }: { children: React.ReactNode }) => children,
  useIsPresent: () => presence.present,
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;
afterEach(async () => { await act(async () => root?.unmount()); document.body.innerHTML = ""; presence.present = true; });

it("keeps an exiting page's pathname and search together while the present page follows URL changes", async () => {
  function Reader() {
    return h("output", { "data-present": useContext(PagePresence) }, `${useContext(PathnameContext)}?${useContext(SearchParamsContext)}`);
  }
  const container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  const render = async (path: string, search: string) => {
    await act(async () => root!.render(
      h(PathnameContext.Provider, { value: path },
        h(SearchParamsContext.Provider, { value: new URLSearchParams(search) },
          h(kit.PageSwap, { routeKey: "kept-page", reduced: false, children: h(Reader) }))),
    ));
  };
  await render("/users/person", "page=2");
  await render("/users/person", "page=3");
  expect(container.querySelector("output")?.textContent).toBe("/users/person?page=3");
  expect(container.querySelector("output")?.dataset.present).toBe("true");
  presence.present = false;
  await render("/users", "q=citra");
  expect(container.querySelector("output")?.textContent).toBe("/users/person?page=3");
  expect(container.querySelector("output")?.dataset.present).toBe("false");
  // Fast Back can make the leaving copy present again; it must resume the live URL.
  presence.present = true;
  await render("/users/person", "page=4");
  expect(container.querySelector("output")?.textContent).toBe("/users/person?page=4");
  expect(container.querySelector("output")?.dataset.present).toBe("true");
});
