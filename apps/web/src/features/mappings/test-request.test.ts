// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const push = vi.fn();
const send = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/client/api", () => ({ api: (...args: unknown[]) => send(...args), errorText: (e: Error) => e.message }));
const { TestRequest } = await import("./test-request");
let root: Root;
afterEach(async () => { await act(async () => root?.unmount()); sessionStorage.clear(); vi.clearAllMocks(); });

it("keeps an acknowledged command locked while navigation is delayed", async () => {
  send.mockResolvedValue({ id: "execution-1" });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
  await act(async () => root.render(h(TestRequest, {
    actorId: "actor-1", path: "/api/spaces/space-1/mappings/map-1/versions/version-1",
    href: "/spaces/space-1/mappings/map-1", subject: "member-1", destination: "Development",
  })));
  const button = () => document.querySelector("button")!;
  await vi.waitFor(async () => { await act(async () => {}); expect(button().disabled).toBe(false); });
  await act(async () => button().click());
  expect(send).toHaveBeenCalledTimes(1);
  expect(push).toHaveBeenCalledWith("/spaces/space-1/mappings/map-1/executions/execution-1");
  expect(button().getAttribute("aria-disabled")).toBe("true");
  await act(async () => button().click());
  expect(send).toHaveBeenCalledTimes(1);
  expect(push).toHaveBeenCalledTimes(1);
});
