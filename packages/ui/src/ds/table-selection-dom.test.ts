// @vitest-environment happy-dom
import { act, createElement as h, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionsIcon } from "../ui/icons";
import { DataTable } from "./data-table";
import { Toolbar } from "./toolbar";
import { type TableSelection, useTableSelection } from "./use-table-selection";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let selection: TableSelection;
const change = vi.fn();
const defaults = { keys: ["a", "b"], scopeKey: "account:one/space:one/filter:active", pageKey: "page:1/sort:name", filterKey: "status=active", pending: false, total: 20 };
type Input = Parameters<typeof useTableSelection>[0];
function Harness(props: Input) {
  const state = useTableSelection(props);
  useLayoutEffect(() => { selection = state; });
  return h("div", {},
    h(Toolbar, { children: h("button", {}, "Views"), bulk: { active: state.scope.count > 0, pending: state.pending, controls: h("button", { onClick: change }, "Delete selected") } }),
    h(DataTable<{ id: string }>, {
      label: "Records", rows: props.keys.map(id => ({ id })), rowKey: r => r.id, selection: state,
      columns: [{ key: "name", header: "Name", cell: r => h("a", { href: `/records/${r.id}` }, r.id) }],
      empty: { title: "Empty", description: "None", icon: SessionsIcon },
      rowActions: () => h("button", { onClick: change }, "Delete row"),
    }),
  );
}
async function render(over: Partial<Input> = {}) {
  if (!root) { const host = document.createElement("div"); document.body.append(host); root = createRoot(host); }
  await act(async () => root!.render(h(Harness, { ...defaults, ...over })));
}
afterEach(async () => { await act(async () => root?.unmount()); root = null; document.body.innerHTML = ""; change.mockClear(); });

describe("shared table selection", () => {
  for (const [name, next] of [
    ["filter", { scopeKey: "account:one/space:one/filter:inactive", filterKey: "status=inactive" }],
    ["sort", { pageKey: "page:1/sort:-name" }],
    ["paging", { pageKey: "page:2/sort:name" }],
  ] as const) it(`${name}: retained rows cannot be selected or mutated, and settlement contains only current ids`, async () => {
    await render();
    await act(async () => selection.toggle("a"));
    const revision = selection.revision;
    await render({ ...next, pending: true });
    expect(selection.isCurrent(revision)).toBe(false);
    expect(document.querySelectorAll("tbody tr")).toHaveLength(2);
    expect(document.querySelector("tbody a")!.getAttribute("href")).toBe("/records/a");
    for (const input of document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) expect(input.disabled).toBe(true);
    for (const button of document.querySelectorAll<HTMLButtonElement>("fieldset button")) expect(button.closest("fieldset")!.disabled).toBe(true);
    await act(async () => { selection.toggle("a"); selection.togglePage(); selection.selectAll(); });
    expect(selection.scope.count).toBe(0);
    await render({ ...next, keys: ["c"] });
    expect(selection.scope).toEqual({ kind: "page", ids: [], count: 0 });
    await act(async () => selection.toggle("a"));
    expect(selection.scope.count).toBe(0);
    await act(async () => selection.toggle("c"));
    expect(selection.scope).toEqual({ kind: "page", ids: ["c"], count: 1 });
  });

  it("a same-query refresh intersects explicit selection with settled ids", async () => {
    await render(); await act(async () => selection.togglePage());
    const revision = selection.revision;
    await render({ keys: ["b", "c"] });
    expect(selection.scope).toEqual({ kind: "page", ids: ["b"], count: 1 });
    expect(selection.isCurrent(revision)).toBe(false);
  });

  for (const scopeKey of ["account:two/space:one/filter:active", "account:one/space:two/filter:active", "account:one/space:one/filter:inactive"]) {
    it(`invalidates all-matches and pending confirmations on ${scopeKey}`, async () => {
      await render(); await act(async () => selection.togglePage()); await act(async () => selection.selectAll());
      expect(selection.scope).toEqual({ kind: "all", filterKey: "status=active", count: 20 });
      const revision = selection.revision;
      await render({ scopeKey });
      expect(selection.scope).toEqual({ kind: "page", ids: [], count: 0 });
      expect(selection.isCurrent(revision)).toBe(false);
    });
  }

  it("retry keeps unsafe rows disabled; cancel back to the earlier page never restores old selection", async () => {
    await render(); await act(async () => selection.togglePage());
    await render({ pageKey: "page:2", pending: true });
    await render({ pageKey: "page:2", keys: [], pending: true });
    await render({ pageKey: "page:2", pending: true });
    await act(async () => selection.togglePage());
    expect(selection.scope.count).toBe(0);
    await render();
    expect(selection.scope.count).toBe(0);
  });

  it("all-matches is opt-in, page-only is reversible, and a canceled confirmation leaves selection alone", async () => {
    await render(); await act(async () => selection.togglePage());
    expect(selection.scope).toEqual({ kind: "page", ids: ["a", "b"], count: 2 });
    await act(async () => selection.selectAll());
    const revision = selection.revision;
    expect(selection.isCurrent(revision)).toBe(true);
    await render(); // Cancel closes the consumer dialog without touching selection.
    expect(selection.isCurrent(revision)).toBe(true);
    await act(async () => selection.selectPage());
    expect(selection.scope).toEqual({ kind: "page", ids: ["a", "b"], count: 2 });
    await act(async () => selection.clear());
    expect(selection.scope.count).toBe(0);
  });

  it("the filter key itself invalidates all-matches even if the account and page keys stay unchanged", async () => {
    await render(); await act(async () => selection.togglePage()); await act(async () => selection.selectAll());
    await render({ filterKey: "status=inactive", pending: true });
    expect(selection.scope).toEqual({ kind: "page", ids: [], count: 0 });
  });

  it("a confirmation waiting on deferred work is invalid after leaving the list", async () => {
    await render(); await act(async () => selection.toggle("a"));
    const { isCurrent, revision } = selection;
    await act(async () => root!.unmount()); root = null;
    expect(isCurrent(revision)).toBe(false);
  });

  it("unchecking an all-matches row after a refresh selects only the other current page ids", async () => {
    await render(); await act(async () => selection.togglePage()); await act(async () => selection.selectAll());
    await render({ keys: ["b", "c"] });
    await act(async () => selection.toggle("c"));
    expect(selection.scope).toEqual({ kind: "page", ids: ["b"], count: 1 });
  });

  it("disables an existing bulk toolbar while pending without delaying unrelated controls", async () => {
    await render(); await act(async () => selection.toggle("a"));
    await render({ pending: true });
    expect(document.querySelector<HTMLFieldSetElement>('[aria-label="Bulk actions"]')!.disabled).toBe(true);
    expect(document.querySelector('a[href="/records/a"]')!.closest("[inert]")).toBeNull();
    expect(selection.isCurrent(selection.revision)).toBe(false);
  });
});
