import { expect, it } from "vitest";
import { jsonTokens } from "./json-tokens";
it("colours JSON without changing escaped strings, markup, numbers or punctuation", () => {
  const code = JSON.stringify({ message: '<img onerror="x">', enabled: true, empty: null, count: -1.2e30 }, null, 2);
  const tokens = jsonTokens(code);
  expect(tokens.map(t => t.text).join("")).toBe(code);
  expect(tokens.filter(t => t.kind === "key")).toHaveLength(4);
  expect(tokens.filter(t => t.kind === "literal").map(t => t.text)).toEqual(["true", "null"]);
  expect(tokens.some(t => t.kind === "number")).toBe(true);
});
