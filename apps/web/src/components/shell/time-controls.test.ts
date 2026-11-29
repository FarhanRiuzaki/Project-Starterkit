// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { TimeControls } from "./time-controls";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("next/navigation", () => ({ usePathname: () => "/users", useSearchParams: () => new URLSearchParams("q=citra") }));
vi.mock("@starterkit/ui/ui/toast", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
let root: Root | undefined;
let unsubscribe: (() => void) | undefined;
afterEach(async () => { await act(async () => { unsubscribe?.(); root?.unmount(); }); document.body.innerHTML = ""; });

it("waits for a page query to subscribe before offering refresh, then refreshes its filtered key", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const key = ["users", "/api/users?q=citra"];
  client.setQueryData(key, ["Citra"]); // SSR data alone has no query function or active observer yet.
  const read = vi.fn(async () => ["Citra refreshed"]);
  const container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(h(QueryClientProvider, { client }, h(TimeControls))));
  const button = container.querySelector<HTMLButtonElement>('[aria-label="Refresh now"]')!;
  expect(button.disabled).toBe(true);
  await act(async () => button.click());
  expect(read).not.toHaveBeenCalled();
  const observer = new QueryObserver(client, { queryKey: key, queryFn: read });
  await act(async () => { unsubscribe = observer.subscribe(() => {}); });
  expect(button.disabled).toBe(false);
  await act(async () => button.click());
  expect(read).toHaveBeenCalledTimes(1);
  expect(client.getQueryData(key)).toEqual(["Citra refreshed"]);
});
