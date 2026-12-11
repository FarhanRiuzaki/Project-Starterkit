import { describe, expect, it } from "vitest";
import { history } from "./editor-history";

const { start, push, undo, redo } = history<string>({ limit: 100, groupMs: 1000 });

describe("editor history", () => {
  it("undoes and redoes adjacent typing as one edit", () => {
    const beforeTyping = start("");
    const typedFirst = push(beforeTyping, "a", { key: "label", at: 0 });
    const typedSecond = push(typedFirst, "ab", { key: "label", at: 700 });
    const groupedTyping = push(typedSecond, "abc", { key: "label", at: 1400 });
    const undone = undo(groupedTyping);

    expect(undone.now).toBe(beforeTyping.now);
    expect(redo(undone).now).toBe("abc");
    expect(typedFirst.now).toBe("a");
    expect(groupedTyping.future).toEqual([]);
  });

  it.each([
    { key: "description", at: 5 },
    { key: "label", at: 1001 },
    { at: 5 },
  ])("keeps a separate undo step for %j", (edit) => {
    const first = push(start(""), "a", { key: "label", at: 0 });
    const next = push(first, "ab", edit);

    expect(undo(next).now).toBe("a");
  });

  it("drops the oldest undo step on the 101st edit", () => {
    let state = start("0");
    for (let edit = 1; edit <= 101; edit++) {
      state = push(state, String(edit), { at: edit });
    }

    expect(state.past).toHaveLength(100);
    for (let edit = 0; edit < 100; edit++) state = undo(state);
    expect(state.now).toBe("1");
    expect(undo(state)).toBe(state);
  });

  it("clears redo only on the branch where a new edit is made", () => {
    const first = push(start(""), "a", { at: 0 });
    const undone = undo(push(first, "ab", { at: 1 }));
    const branched = push(undone, "ac", { at: 2 });

    expect(branched.future).toEqual([]);
    expect(redo(branched)).toBe(branched);
    expect(redo(undone).now).toBe("ab");
  });

  it("starts a fresh typing group after redo", () => {
    const first = push(start(""), "a", { key: "label", at: 0 });
    const redone = redo(undo(first));
    const next = push(redone, "ab", { key: "label", at: 10 });

    expect(undo(next).now).toBe("a");
  });
});
