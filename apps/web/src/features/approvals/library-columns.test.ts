import { createElement as h, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { WorkflowRowDto } from "@starterkit/shared/contracts/workflows";
import { LIBRARY_COLUMNS, levelsText } from "./library-page";

const W: WorkflowRowDto = { id: "w1", name: "Two eyes", levels: 2, levelNames: ["Review", "Head"], archived: false, published: { version: 3, decidedAt: null }, open: null, bindings: 2, updatedAt: "2026-11-20T00:00:00Z" };
const cell = (key: string, r: WorkflowRowDto = W) => renderToStaticMarkup(h(Fragment, null, LIBRARY_COLUMNS.find((c) => c.key === key)!.cell(r)));

describe("workflows list", () => {
  it("levels summary by name, else a count; live as a status chip; used by links to the workflow's used-by", () => {
    expect(levelsText(W)).toBe("Review · Head");
    expect(levelsText({ levels: 2, levelNames: ["Review", ""] })).toBe("2 levels");
    expect(cell("live")).toContain('data-status="healthy"');
    expect(cell("live", { ...W, published: null })).toContain("Not live");
    expect(cell("live", { ...W, archived: true })).toContain("Archived");
    expect(cell("usedBy")).toContain('href="/workflows/w1#used-by"');
    expect(cell("usedBy")).toContain("2 changes");
    expect(cell("usedBy", { ...W, bindings: 0 })).toContain("Not used");
  });
  it("an open version shows under the name", () => {
    expect(cell("name", { ...W, open: { version: 4, status: "in_review", updatedAt: "" } })).toContain("Version 4 waits for approval");
  });
});
