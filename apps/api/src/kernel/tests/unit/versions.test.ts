import { describe, expect, it } from "bun:test";
import { z } from "zod";
import { canStep, specHash, specIssue } from "../../versions";

describe("specHash", () => {
  it("is the same for the same spec whatever order its keys come in; any value or array order changes it", () => {
    const spec = { name: "a", limits: { min: 1, max: 9 }, fields: ["x", "y"] };
    expect(specHash({ fields: ["x", "y"], limits: { max: 9, min: 1 }, name: "a" })).toBe(specHash(spec));
    expect(specHash(spec)).toMatch(/^[0-9a-f]{64}$/);
    expect(specHash({ ...spec, name: "b" })).not.toBe(specHash(spec));
    expect(specHash({ ...spec, fields: ["y", "x"] })).not.toBe(specHash(spec));
  });
});

describe("canStep", () => {
  it("edit and submit a draft; approve or reject a version in review; nothing else", () => {
    expect([canStep("edit", "draft"), canStep("submit", "draft"), canStep("approve", "in_review"), canStep("reject", "in_review")]).toEqual([true, true, true, true]);
    for (const s of ["in_review", "published", "retired"] as const) expect(canStep("edit", s)).toBe(false);
    for (const s of ["draft", "published", "retired"] as const) expect([canStep("approve", s), canStep("reject", s)]).toEqual([false, false]);
  });
});

describe("specIssue", () => {
  const Body = z.object({
    spec: z.object({
      code: z.string().regex(/^[a-z]+$/, { message: "use a-z only" }),
      name: z.string().min(1),
      mode: z.enum(["daily", "hourly"]),
      limits: z.object({ max: z.number() }).refine((l) => l.max > 0, { message: "The maximum must be above 0" }),
    }),
  });
  const ok = { code: "abc", name: "A", mode: "daily", limits: { max: 1 } };
  const issueOf = (spec: unknown, place?: (p: PropertyKey[]) => string) => specIssue(Body.safeParse({ spec }).error, "spec", place);

  it("names the field of a refine or a pattern with its own message, in sentence case with a full stop", () => {
    expect(issueOf({ ...ok, code: "A1" })).toBe("Check code: Use a-z only.");
    expect(issueOf({ ...ok, limits: { max: 0 } })).toBe("Check limits: The maximum must be above 0.");
  });

  it("an empty value or a value out of the list still names its field; another miss is null (the fixed 400)", () => {
    expect(issueOf({ ...ok, name: "" })).toBe("Check name: Required.");
    expect(issueOf({ ...ok, mode: "weekly" })).toBe("Check mode: Pick one of daily, hourly.");
    expect(issueOf({ ...ok, limits: { max: "x" } })).toBeNull();
    expect(specIssue(new Error("x"))).toBeNull();
  });

  it("`place` puts the spot in words", () => {
    expect(issueOf({ ...ok, code: "A1" }, (p) => `Field ${String(p[0])}`)).toBe("Field code: Use a-z only.");
  });
});
