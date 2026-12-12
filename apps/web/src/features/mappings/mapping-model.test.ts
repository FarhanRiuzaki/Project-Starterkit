import { describe, expect, it } from "vitest";
import { history } from "@starterkit/shared/editor-history";
import type { MappingSpec, MappingTarget } from "@starterkit/shared/contracts/mappings";
import { changeOperation, connectField, graphOf, setValue } from "./mapping-model";

const pin = { bindingId: "one", connectorVersionId: "v1", operationKey: "send", schemaHash: "old" };
const spec: MappingSpec = { schemaVersion: 1, source: { key: "member", version: 1 }, operation: pin, fields: {}, lookups: [] };
const target = (path: string, mode: MappingTarget["mode"] = "mapped"): MappingTarget => ({
  path,
  mode,
  type: "string",
  nullable: false,
  required: true,
  masked: false,
});
const fields = [target("name"), target("system", "fixed"), target("serial", "automatic")];
const source = {
  ...spec.source,
  label: "Member",
  fields: ["a", "b"].map((key) => ({ key, label: key, type: "text" as const, sensitive: false })),
};

describe("mapping editor commands", () => {
  it("map and list share ordered connections and preserve field transforms through combine and undo", () => {
    const first = setValue(spec, "name", { kind: "field", key: "a", transforms: [{ kind: "trim" }] });
    const combined = connectField(first, "b", "name");
    expect(combined.explanation).toMatch(/template/i);
    expect(combined.next.fields.name).toEqual({
      kind: "template",
      tokens: [first.fields.name, { kind: "field", key: "b", transforms: [] }],
    });
    expect(graphOf(combined.next, source, fields).edges).toEqual([
      { sourceKey: "a", targetPath: "name" },
      { sourceKey: "b", targetPath: "name" },
    ]);
    const edits = history<MappingSpec>({ limit: 5, groupMs: 800 });
    expect(edits.undo(edits.push(edits.start(first), combined.next, { at: 0 })).now).toEqual(first);
  });
  it("proposes a lookup replacement with the original key transforms, preserving the table on acceptance or undo", () => {
    const table = { name: "Codes", rows: [{ key: "A", value: "10" }] };
    const before = setValue({ ...spec, lookups: [table] }, "name", {
      kind: "lookup",
      table: table.name,
      key: { kind: "field", key: "a", transforms: [{ kind: "upper" }] },
      fallback: 0,
    });
    const proposed = connectField(before, "b", "name");
    expect(proposed.confirmLookup).toBe(true);
    expect(proposed.explanation).toMatch(/replaces the lookup result and fallback/i);
    expect(before.fields.name?.kind).toBe("lookup");
    expect(proposed.next.fields.name).toEqual({
      kind: "template",
      tokens: [
        { kind: "field", key: "a", transforms: [{ kind: "upper" }] },
        { kind: "field", key: "b", transforms: [] },
      ],
    });
    expect(proposed.next.lookups).toEqual([table]);
    const edits = history<MappingSpec>({ limit: 5, groupMs: 0 });
    expect(edits.undo(edits.push(edits.start(before), proposed.next, { at: 1 })).now).toEqual(before);
  });
  it("shows unmapped required targets and marks fixed and automatic targets read only", () => {
    expect(graphOf(spec, source, fields).targets.map((t) => [t.required, t.state])).toEqual([
      [true, "unmapped"],
      [true, "fixed"],
      [true, "auto"],
    ]);
  });
  it("proposes invalidations without changing the original, including targets now supplied by the connector", () => {
    const old = connectField(connectField(spec, "a", "name").next, "b", "other").next;
    const proposal = changeOperation(old, { ...pin, schemaHash: "new" }, [target("name", "fixed")], fields);
    expect(proposal.invalidated).toEqual(["name", "other"]);
    expect(Object.keys(old.fields)).toEqual(["name", "other"]);
    const edits = history<MappingSpec>({ limit: 5, groupMs: 800 });
    expect(edits.undo(edits.push(edits.start(old), proposal.next, { at: 0 })).now).toEqual(old);
  });
});

it("opens, connects, removes and undoes an assignment to a valid target named toString", () => {
  const targets = [target("toString")];
  expect(graphOf(spec, source, targets).targets[0]?.state).toBe("unmapped");
  const connected = connectField(spec, "a", "toString").next;
  expect(graphOf(connected, source, targets).edges).toEqual([{ sourceKey: "a", targetPath: "toString" }]);
  const edits = history<MappingSpec>({ limit: 5, groupMs: 0 });
  const removed = edits.push(edits.start(connected), setValue(connected, "toString", null), { at: 1 });
  expect(graphOf(removed.now, source, targets).targets[0]?.state).toBe("unmapped");
  expect(edits.undo(removed).now.fields["toString"]).toEqual({ kind: "field", key: "a", transforms: [] });
});
