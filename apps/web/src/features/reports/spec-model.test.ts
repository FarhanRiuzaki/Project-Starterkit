import { describe, expect, it } from "vitest";
import { defaultReportSpec } from "@starterkit/shared/report-spec";
import { history } from "@starterkit/shared/editor-history";
import { addColumn, duplicateColumn, moveColumns, removeColumn, replaceColumn, setGroups, setOutputFormat, setSection } from "./spec-model";

const spec = defaultReportSpec({ key: "spaces.members", version: 1, fields: [
  { key: "name", label: "Member name", type: "text", sensitive: false },
  { key: "username", label: "Username", type: "text", sensitive: true },
] });

describe("report designer edits", () => {
  it("reorders by stable keys and rejects incomplete and duplicate orders", () => {
    expect(moveColumns(spec, ["username", "name"]).columns.map(c => c.header)).toEqual(["Username", "Member name"]);
    expect(moveColumns(spec, ["name", "name"])).toBe(spec);
    expect(moveColumns(spec, ["name"])).toBe(spec);
  });
  it("duplicates, removes and restores columns without mutating the catalog or draft", () => {
    const copy = duplicateColumn(spec, "name", "copy");
    const edits = history<typeof spec>({ limit: 100, groupMs: 1000 });
    const removed = edits.push(edits.start(copy), removeColumn(copy, "copy"), { at: 0 });
    expect(edits.undo(removed).now).toEqual(copy);
    expect(addColumn(spec, spec.columns[0]!)).toBe(spec);
    expect(copy.columns.map(c => c.id)).toEqual(["name", "copy", "username"]);
  });
  it("groups header typing in undo and keeps options when switching output formats", () => {
    const edits = history<typeof spec>({ limit: 100, groupMs: 1000 });
    let state = edits.start(spec);
    for (const [at, header] of ["N", "New"].entries()) state = edits.push(state, replaceColumn(state.now, { ...spec.columns[0]!, header }), { at, key: "name-header" });
    expect(edits.undo(state).now).toEqual(spec);
    const grouped = setSection(setGroups(spec, ["name"]), "title", "Team");
    expect(setOutputFormat(setOutputFormat(grouped, "pdf"), "csv")).toEqual(grouped);
  });
});
