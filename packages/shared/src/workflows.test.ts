import { describe, expect, it } from "vitest";
import { ChainSpec, DraftChainSpec } from "./contracts/workflows";
import { groupNeeds, levelLabel, needText } from "./workflows";

describe("groupNeeds", () => {
  it("any = one, all = every eligible person (at least one), count = n; short when not enough people", () => {
    expect(groupNeeds({ kind: "any" }, 3, 0)).toEqual({ left: 1, short: false });
    expect(groupNeeds({ kind: "any" }, 0, 0)).toEqual({ left: 1, short: true });
    expect(groupNeeds({ kind: "all" }, 2, 1)).toEqual({ left: 2, short: false });
    expect(groupNeeds({ kind: "all" }, 0, 0)).toEqual({ left: 1, short: true });
    expect(groupNeeds({ kind: "count", n: 3 }, 1, 1)).toEqual({ left: 2, short: true });
    expect(groupNeeds({ kind: "count", n: 2 }, 1, 2)).toEqual({ left: 0, short: false });
  });
  it("words", () => {
    expect([needText({ kind: "any" }), needText({ kind: "all" }), needText({ kind: "count", n: 2 })]).toEqual(["1 of", "all of", "2 of"]);
    expect([levelLabel({ name: "" }, 0), levelLabel({ name: "Finance" }, 1)]).toEqual(["Level 1", "Level 2 (Finance)"]);
  });
});

describe("contracts", () => {
  const group = { roles: ["Approver"], users: [], need: { kind: "any" } };
  it("a workflow has a name and at least one level, and each group names someone", () => {
    expect(ChainSpec.safeParse({ name: " ", levels: [] }).success).toBe(false);
    expect(ChainSpec.safeParse({ name: "A", levels: [{ name: "", groups: [{ ...group, roles: [] }] }] }).success).toBe(false);
    expect(ChainSpec.safeParse({ name: "A", levels: [{ name: "", groups: [group] }] }).success).toBe(true);
  });
  it("a draft may be unnamed with a group naming nobody yet", () => {
    expect(DraftChainSpec.safeParse({ name: "", levels: [{ name: "", groups: [{ ...group, roles: [] }] }] }).success).toBe(true);
  });
});
