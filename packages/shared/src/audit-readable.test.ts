import { describe, expect, it } from "vitest";
import { readableActivityChanges, activityHighlights, auditJson } from "./audit-readable";

describe("generic readable audit snapshots", () => {
  it("explains a nested array change without module-specific rendering", () => {
    const before = { spec: { name: "", levels: [{ name: "", groups: [] }] } };
    const after = { spec: { name: "", levels: [{ name: "", groups: [] }, { name: "Finance", groups: [] }] } };
    const view = readableActivityChanges("workflow.save", before, after);
    expect(view.rows).toContainEqual(expect.objectContaining({ label: "Approval levels", before: "1", after: "2" }));
    expect(view.rows).toContainEqual(expect.objectContaining({ label: "Level 2 · Name", before: "Not recorded", after: "Finance" }));
    expect(activityHighlights("workflow.save", before, after)).toContain("Approval levels: 1 → 2");
  });
  it("new modules and unknown nested fields work without a registration", () => {
    const view = readableActivityChanges("inventory.adjust", { settings: { reorderPoint: 4, suppliers: ["A"] } }, { settings: { reorderPoint: 8, suppliers: ["A", "B"] } });
    expect(view.rows).toContainEqual(expect.objectContaining({ label: "Settings · Reorder point", before: "4", after: "8" }));
    expect(view.rows).toContainEqual(expect.objectContaining({ label: "Settings · Suppliers", before: "A", after: "A\nB" }));
  });
  it("never leaks secrets in either view or invents changes to masked values", () => {
    const before = { nested: { password: "old", secret: "old" } }, after = { nested: { password: "new", secret: "new" } };
    expect(readableActivityChanges("unknown.change", before, after).rows).toEqual([]);
    expect(auditJson(after)).not.toContain('"new"');
    expect(after.nested.password).toBe("new");
  });
  it("keeps missing, null and blank distinct and retains generic type changes", () => {
    const view = readableActivityChanges("unknown.change", { value: null, text: "" }, { value: { nested: true } });
    expect(view.rows).toContainEqual(expect.objectContaining({ label: "Value", before: "Not set", after: "Not recorded" }));
    expect(view.rows).toContainEqual(expect.objectContaining({ label: "Text", before: "Empty text", after: "Not recorded" }));
    expect(view.rows).toContainEqual(expect.objectContaining({ label: "Value · Nested", before: "Not recorded", after: "Yes" }));
  });
  it("retains deleted snapshots and keeps technical identifiers available separately", () => {
    const view = readableActivityChanges("workflow.discard", { id: "w1", spec: { name: "Travel", levels: [] } }, null);
    expect(view.heading).toBe("Values before discard");
    expect(view.rows).toContainEqual(expect.objectContaining({ label: "Name", kind: "value", value: "Travel" }));
    expect(view.technicalRows).toContainEqual(expect.objectContaining({ label: "ID", value: "w1" }));
    expect(auditJson({ id: "w1" })).toContain('"w1"');
  });
});
it("nested type changes remain visible even when their display text matches", () => {
  const view = readableActivityChanges("new.change", { settings: { value: 1 } }, { settings: { value: "1" } });
  expect(view.rows).toContainEqual(expect.objectContaining({ before: "1 (number)", after: "1 (text)" }));
});
it("keeps each nested array item identifiable across parent groups", () => {
  const after = { spec: { levels: [{ name: "A", groups: [{ roles: ["Admin"] }] }, { name: "B", groups: [{ roles: ["Viewer"] }] }] } };
  const rows = readableActivityChanges("workflow.create", null, after).rows;
  expect(rows.map(r => r.label)).toContain("Level 1 · Group 1 · Roles");
  expect(rows.map(r => r.label)).toContain("Level 2 · Group 1 · Roles");
});
it("treats prototype-like keys and status values as untrusted plain text", () => {
  const after = JSON.parse('{"__proto__":{"constructor":"literal"},"settings":{"status":"__proto__"}}');
  const view = readableActivityChanges("future.create", null, after);
  expect(view.rows.some(r => r.kind === "change" && r.after === "literal")).toBe(true);
  expect(view.rows.some(r => r.kind === "change" && r.after === "__proto__")).toBe(true);
});
