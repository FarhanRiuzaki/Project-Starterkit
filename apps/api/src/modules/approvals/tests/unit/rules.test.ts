import { describe, expect, it } from "bun:test";
import { allTriggers, registerTriggers, triggerOf } from "../../registry";
import { pick } from "../../rules";

const A = "0190f5a0-0000-7000-8000-00000000000a", B = "0190f5a0-0000-7000-8000-00000000000b";
const big = { all: [{ field: "x.amount", op: "gte" as const, value: "100" }] };

describe("pick", () => {
  it("the first rule whose condition holds, else otherwise, else no approval", () => {
    const spec = { rules: [{ name: "Big", when: big, workflowId: A }, { name: "Any", when: { any: [{ field: "x.amount", op: "not_empty" as const }] }, workflowId: B }], otherwise: null };
    expect(pick(spec, { "x.amount": "150" })).toEqual({ rule: "Big", workflowId: A });
    expect(pick(spec, { "x.amount": "5" })).toEqual({ rule: "Any", workflowId: B });
    expect(pick(spec, {})).toBeNull();
    expect(pick({ rules: [], otherwise: B }, {})).toEqual({ rule: "Otherwise", workflowId: B });
  });
});

describe("the registry", () => {
  it("a module's trigger is found by module and kind; registering a key again replaces it", () => {
    const def = { module: "zz_test", kind: "ping", label: "Ping", description: "", viewPerm: "project.view" as const, fields: [], onApproved: async () => {} };
    registerTriggers([def]);
    registerTriggers([{ ...def, label: "Ping again" }]);
    expect(triggerOf("zz_test", "ping")?.label).toBe("Ping again");
    expect(allTriggers().filter((t) => t.module === "zz_test")).toHaveLength(1);
    expect(triggerOf("zz_test", "pong")).toBeUndefined();
  });
});
