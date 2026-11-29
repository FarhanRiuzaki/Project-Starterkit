// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import { PagePresence } from "@starterkit/ui/motion";
import { usePublishTrail, useTrail } from "./crumb-trail";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;
afterEach(async () => { await act(async () => root?.unmount()); document.body.innerHTML = ""; });

function Header({ path, title }: { path: string; title: string }) {
  usePublishTrail(path, [{ label: title }]);
  return null;
}
function Reader({ path }: { path: string }) {
  return h("output", null, useTrail(path).map(c => c.label).join(" / "));
}

it("republishes a detail that re-enters without a path change, even when the exiting list then unmounts", async () => {
  const container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  const render = async (detailPresent: boolean, listMounted: boolean) => {
    await act(async () => root!.render(h("div", null,
      h(Reader, { path: detailPresent ? "/users/one" : "/users" }),
      h(PagePresence.Provider, { value: detailPresent }, h(Header, { path: "/users/one", title: "Citra Lestari" })),
      listMounted && h(PagePresence.Provider, { value: !detailPresent }, h(Header, { path: "/users", title: "Users" })),
    )));
  };
  await render(true, false);
  expect(container.textContent).toBe("Citra Lestari");
  await render(false, true);
  expect(container.textContent).toBe("Users");
  await render(true, true);
  expect(container.textContent).toBe("Citra Lestari");
  await render(true, false);
  expect(container.textContent).toBe("Citra Lestari");
});

it("publishes without the deferred layer, updates the title and clears only the owner's trail", async () => {
  const container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  const render = async (title: string | null) => {
    await act(async () => root!.render(h("div", null, h(Reader, { path: "/users/one" }), title && h(Header, { path: "/users/one", title }))));
  };
  await render("Citra"); expect(container.textContent).toBe("Citra");
  await render("Citra Lestari"); expect(container.textContent).toBe("Citra Lestari");
  await render(null); expect(container.textContent).toBe("");
});
