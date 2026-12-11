import { describe, expect, it, vi } from "vitest";
import { mappingCommands, type FieldMapGraph } from "../lib/field-map";

const graph: FieldMapGraph = {
  sources: [{ id: "people", label: "People", fields: [{ key: "name", label: "Name", type: "text" }, { key: "code", label: "Code", type: "text" }] }],
  targets: [
    { path: "full", label: "Full name", type: "text", required: true, state: "mapped" },
    { path: "group", label: "Group", type: "object", required: false, state: "unmapped", leaf: false },
    { path: "constant", label: "Constant", type: "text", required: false, state: "fixed" },
    { path: "created", label: "Created", type: "date", required: false, state: "auto" },
    { path: "empty", label: "Empty", type: "text", required: false, state: "unmapped" },
    { path: "broken", label: "Broken", type: "text", required: false, state: "invalid" },
  ],
  edges: [{ sourceKey: "name", targetPath: "full" }],
};

describe("field mapping commands", () => {
  it("refuses unknown keys, parent fields, fixed and automatic targets, and an existing connection", () => {
    const onConnect = vi.fn(), onRemove = vi.fn();
    const commands = mappingCommands({ graph, onConnect, onRemove });
    for (const path of ["constant", "created", "group", "absent", "full"]) commands.connect("name", path);
    commands.connect("absent", "empty");
    commands.connect("code", "full");
    expect(onConnect.mock.calls).toEqual([["code", "full"]]);
    for (const path of ["constant", "created", "group", "absent", "empty", "full", "broken"]) commands.remove(path);
    expect(onRemove.mock.calls).toEqual([["full"], ["broken"]]);
  });

  it("refuses document changes in read-only mode", () => {
    const onConnect = vi.fn(), onRemove = vi.fn();
    const commands = mappingCommands({ graph, readOnly: true, onConnect, onRemove });
    commands.connect("name", "empty");
    commands.remove("full");
    expect(onConnect).not.toHaveBeenCalled();
    expect(onRemove).not.toHaveBeenCalled();
  });
});
