import { describe, expect, it } from "vitest";
import type { CatalogField } from "@starterkit/shared/conditions";
import type { TriggerDto } from "@starterkit/shared/contracts/workflows";
import { bindingLines, bindingProblem, draftOf, newRule, openLines, toSpec } from "./binding-model";

const fields: CatalogField[] = [{ key: "project.name", label: "Name", kind: "text" }, { key: "project.age_days", label: "Age in days", kind: "number" }];
const W = "0190f5a0-0000-7000-8000-00000000000a";
const bound = (spec: NonNullable<TriggerDto["binding"]>["spec"]): Pick<TriggerDto, "binding" | "fields"> => ({
  fields, binding: { spec, updatedBy: null, updatedAt: "", workflows: [{ id: W, name: "Two eyes", live: true, archived: false }] },
});

describe("binding model", () => {
  it("an unbound change starts with no rules and needs no approval", () => {
    expect(draftOf({ binding: null })).toEqual({ rules: [], otherwise: null });
    expect(bindingLines({ binding: null, fields })).toEqual(["Needs no approval: no rule picks a workflow."]);
  });
  it("a new rule tests the first field with a comparison its kind offers", () => {
    expect(newRule(fields)).toEqual({ name: "", when: { all: [{ field: "project.name", op: "eq", value: "" }] }, workflowId: "" });
  });
  it("names the first thing missing, rule by rule, then asks for something to pick", () => {
    const r = newRule(fields);
    expect(bindingProblem({ rules: [r], otherwise: null })).toBe("Name rule 1.");
    expect(bindingProblem({ rules: [{ ...r, name: "Q4" }], otherwise: null })).toBe("Give a value to every condition of rule 1.");
    const valued = { ...r, name: "Q4", when: { all: [{ field: "project.name", op: "starts_with" as const, value: "Q4" }] } };
    expect(bindingProblem({ rules: [valued], otherwise: null })).toBe("Pick the workflow rule 1 uses.");
    expect(bindingProblem({ rules: [{ ...valued, workflowId: W }], otherwise: null })).toBeNull();
    expect(bindingProblem({ rules: [{ ...r, name: "E", when: { all: [{ field: "project.name", op: "empty" }] }, workflowId: W }], otherwise: null })).toBeNull();
    expect(bindingProblem({ rules: [], otherwise: null })).toBe("Add a rule or pick a workflow for every other change.");
    expect(bindingProblem({ rules: [], otherwise: W })).toBeNull();
  });
  it("saves names trimmed and list values without blanks", () => {
    const spec = toSpec({ rules: [{ name: " Q4 ", when: { any: [{ field: "project.name", op: "in", value: ["A", " ", "B "] }] }, workflowId: W }], otherwise: null });
    expect(spec).toEqual({ rules: [{ name: "Q4", when: { any: [{ field: "project.name", op: "in", value: ["A", "B"] }] }, workflowId: W }], otherwise: null });
  });
  it("reads the rules back as sentences with the workflows' names", () => {
    expect(bindingLines(bound({ rules: [{ name: "Old", when: { all: [{ field: "project.age_days", op: "gte", value: "30" }] }, workflowId: W }], otherwise: null })))
      .toEqual(["Old: when age in days is at least 30 → Two eyes", "Every other change needs no approval"]);
    expect(bindingLines(bound({ rules: [], otherwise: W }))).toEqual(["Every other change → Two eyes"]);
  });
  it("a draft being written or waiting is edited and read from the open change; removing the rules reads as such", () => {
    const open = (spec: NonNullable<TriggerDto["open"]>["spec"]): NonNullable<TriggerDto["open"]> => ({
      id: "v", version: 2, status: "draft", spec, maker: null, submittedBy: null, submittedAt: null, decidedBy: null, decidedAt: null, reviewComment: null, overrideReason: null,
      updatedAt: "", workflows: [{ id: W, name: "Two eyes", live: true, archived: false }],
    });
    const live = bound({ rules: [], otherwise: W });
    expect(draftOf({ ...live, open: open({ rules: [], otherwise: null }) })).toEqual({ rules: [], otherwise: null });
    expect(draftOf({ ...live, open: null })).toEqual({ rules: [], otherwise: W });
    expect(openLines({ fields, open: open({ rules: [], otherwise: null }) })).toEqual(["Removes every rule: this change needs no approval once it is published."]);
    expect(openLines({ fields, open: open({ rules: [], otherwise: W }) })).toEqual(["Every other change → Two eyes"]);
  });
});
