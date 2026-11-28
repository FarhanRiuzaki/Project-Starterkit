import { describe, expect, it } from "vitest";
import { type CatalogField, conditionFields, conditionText, evaluate } from "./conditions";
import { BindingSpec, Condition } from "./contracts/workflows";

const catalog: CatalogField[] = [
  { key: "project.name", label: "Name", kind: "text" },
  { key: "project.age_days", label: "Age in days", kind: "number" },
];

describe("evaluate", () => {
  it("compares whole numbers as bigint, so money in minor units never loses precision", () => {
    const c = { all: [{ field: "x.amount", op: "gte" as const, value: "2500000000" }] };
    expect(evaluate(c, { "x.amount": "2500000000" })).toBe(true);
    expect(evaluate(c, { "x.amount": "1" })).toBe(false);
    expect(evaluate({ all: [{ field: "x.amount", op: "gte", value: "999999999999999998" }] }, { "x.amount": "999999999999999999" })).toBe(true);
  });
  it("a field the data doesn't have fails its clause, never throws", () => {
    expect(evaluate({ all: [{ field: "project.name", op: "in", value: ["A"] }] }, {})).toBe(false);
  });
  it("any of a nested all, or a single clause", () => {
    const c = { any: [{ all: [{ field: "t", op: "eq" as const, value: "A" }, { field: "s", op: "eq" as const, value: "C" }] }, { field: "t", op: "eq" as const, value: "1" }] };
    expect(evaluate(c, { t: "A", s: "C" })).toBe(true);
    expect(evaluate(c, { t: "1" })).toBe(true);
    expect(evaluate(c, { t: "A", s: "B" })).toBe(false);
  });
  it("text is trimmed; starts with and contains ignore case; empty and not one of", () => {
    expect(evaluate({ all: [{ field: "x", op: "starts_with", value: "Q4" }] }, { x: "  q4-plan " })).toBe(true);
    expect(evaluate({ all: [{ field: "x", op: "contains", value: "PL" }] }, { x: "plan" })).toBe(true);
    expect(evaluate({ all: [{ field: "x", op: "empty" }] }, { x: "  " })).toBe(true);
    expect(evaluate({ all: [{ field: "x", op: "not_in", value: ["A"] }] }, { x: "B" })).toBe(true);
  });
});

describe("sentences and fields", () => {
  it("reads a rule as a sentence from the caller's catalog", () => {
    const c = { all: [{ field: "project.name", op: "starts_with" as const, value: "Q4" }, { field: "project.age_days", op: "gte" as const, value: "30" }] };
    expect(conditionText(c, catalog)).toBe("Name starts with Q4 and Age in days is at least 30");
    expect(conditionFields(c)).toEqual(["project.name", "project.age_days"]);
    expect(conditionText({ any: [{ field: "gone.x", op: "empty" }] }, catalog)).toBe("A field no longer offered is empty");
  });
});

describe("contracts", () => {
  const W = "0190f5a0-0000-7000-8000-000000000001";
  const rule = { name: "R", when: { all: [{ field: "project.age_days", op: "gte", value: "1" }] }, workflowId: W };
  it("caps rules at 20 and nesting at 2 levels", () => {
    expect(BindingSpec.safeParse({ rules: Array(21).fill(rule), otherwise: W }).success).toBe(false);
    const deep = { all: [{ any: [{ all: [{ field: "x", op: "eq", value: "1" }] }] }] };
    expect(Condition.safeParse(deep).success).toBe(false);
    expect(BindingSpec.safeParse({ rules: [rule], otherwise: null }).success).toBe(true);
  });
  it("a binding picks a workflow somewhere, and a field key is a lower case dot path", () => {
    expect(BindingSpec.safeParse({ rules: [], otherwise: null }).success).toBe(false);
    expect(Condition.safeParse({ all: [{ field: "Project.Name", op: "eq", value: "x" }] }).success).toBe(false);
  });
});
