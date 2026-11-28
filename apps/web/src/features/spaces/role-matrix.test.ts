import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ROLE_LABEL, SPACE_ACTION, SPACE_ROLES, type SpaceAction } from "@starterkit/shared/spaces";
import { ROLE_MATRIX, RoleMatrix } from "./role-matrix";

const rows = ROLE_MATRIX.flatMap((g) => g.rows);
/** The roles whose cell in `cells` is `kind`, in SPACE_ROLES order. */
const holding = (cells: readonly string[], kind: string) => SPACE_ROLES.filter((_, i) => cells[i] === kind);

describe("RoleMatrix: the space roles × the actions the API guards (SPACE_ACTION)", () => {
  it("a cell per role on every row", () => {
    for (const r of rows) expect(r.cells, r.action).toHaveLength(SPACE_ROLES.length);
  });

  it("every space action is a row, and each row's cells are the roles its API guard lets in", () => {
    const seen = new Set<SpaceAction>();
    for (const r of rows) {
      if (!r.does) continue;
      seen.add(r.does);
      expect(holding(r.cells, "does"), r.action).toEqual(SPACE_ROLES.filter((x) => (SPACE_ACTION[r.does!] as readonly string[]).includes(x)));
    }
    expect([...seen].sort()).toEqual(Object.keys(SPACE_ACTION).sort());
  });

  it("a read row is every member's (the API's SPACE_ROLES guards); an action row says nothing of the roles it leaves out", () => {
    for (const r of rows.filter((x) => x.views)) expect(holding(r.cells, "views"), r.action).toEqual([...SPACE_ROLES]);
    for (const r of rows.filter((x) => !x.views)) expect(holding(r.cells, "views"), r.action).toEqual([]);
  });

  it("renders a table with the roles as columns; a dash cell says Not allowed to a screen reader; the app roles under it", () => {
    const html = renderToStaticMarkup(h(RoleMatrix));
    expect([...html.matchAll(/<th scope="col"[^>]*>([^<]+)</g)].map((m) => m[1])).toEqual(["Action", ...SPACE_ROLES.map((r) => ROLE_LABEL[r])]);
    expect([...html.matchAll(/<th scope="row"/g)]).toHaveLength(rows.length);
    const none = rows.flatMap((r) => r.cells).filter((c) => c === "none").length;
    expect(html.match(/<span class="sr-only">Not allowed<\/span>/g) ?? []).toHaveLength(none);
    expect(html).not.toMatch(/text-fg-4/);
    expect(html).toContain("A Superadmin holds every role in every space.");
  });
});
