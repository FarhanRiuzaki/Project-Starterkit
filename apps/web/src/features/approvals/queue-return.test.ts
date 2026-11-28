import { describe, expect, it } from "vitest";
import { focusTarget, sameQueue } from "./queue-return";

describe("return to the queue: which row gets focus", () => {
  const r = { rowId: "b", ids: ["a", "b", "c", "d"] };
  it("the same row while it is listed", () => expect(focusTarget(r, ["a", "b", "c", "d"])).toBe("b"));
  it("else the first row after it that is still listed", () => {
    expect(focusTarget(r, ["a", "c", "d"])).toBe("c");
    expect(focusTarget(r, ["a", "d", "e"])).toBe("d");
  });
  it("else the row now at its place (moved up from the next page)", () => expect(focusTarget({ rowId: "d", ids: ["a", "b", "c", "d"] }, ["a", "b", "c", "e"])).toBe("e"));
  it("on another page (the old one was past the end), never a row from before it", () => {
    expect(focusTarget({ rowId: "d", ids: ["c", "d"] }, ["a", "b"], false)).toBeNull();
    expect(focusTarget({ rowId: "d", ids: ["c", "d"] }, ["a", "d"], false)).toBe("d");
  });
  it("else none: the heading", () => {
    expect(focusTarget({ rowId: "d", ids: ["a", "b", "c", "d"] }, ["a", "b", "c"])).toBeNull();
    expect(focusTarget(r, [])).toBeNull();
  });
});

describe("return to the queue: the same queue", () => {
  it("ignores the page (moved to the last one) and the order of the parameters", () => {
    expect(sameQueue("/approvals?mine=1&page=3", "/approvals?mine=1&page=2")).toBe(true);
    expect(sameQueue("/approvals?q=a&mine=1", "/approvals?mine=1&q=a")).toBe(true);
  });
  it("other filters or another page path are another queue", () => {
    expect(sameQueue("/approvals?mine=1", "/approvals")).toBe(false);
    expect(sameQueue("/approvals?mine=1&q=a", "/approvals?mine=1&q=b")).toBe(false);
    expect(sameQueue("/approvals?mine=1", "/workflows?mine=1")).toBe(false);
  });
});
