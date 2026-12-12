import { expect, it } from "bun:test";
import type { DataField } from "@starterkit/shared/data-fields";
import { compileFormula } from "../../formula";

const fields: DataField[] = [
  { key: "amount", type: "number", label: "Amount", sensitive: false },
  { key: "name", type: "text", label: "Name", sensitive: true },
];
it("extracts typed static references from every branch and evaluates only the restricted CEL subset", () => {
  const f = compileFormula('row.amount > 0.0 ? row.name : "row.other"', fields);
  if (!f.ok) throw new Error(f.error);
  expect([...f.refs].sort()).toEqual(["amount", "name"]);
  expect(f.run({ amount: 0, name: "secret" }, { remaining: 100 })).toBe("row.other");
  expect(f.run({ amount: null, name: "secret" }, { remaining: 100 })).toBeNull();
  expect(() => f.run({ amount: 1, name: "abc" }, { remaining: 1 })).toThrow(/budget/i);
});
it("rejects unavailable and dynamic access, macros, regex, type errors and excessive expression size or depth", () => {
  for (const expr of ['row', 'row["name"]', 'row[row.name]', 'row.unknown', 'row.name.foo', 'row.name + true',
    'row.name.matches("x")', '[1,2].exists(x, x > 0)', "has(row.name)", "row.name +", "1+".repeat(30) + "1",
    '"a"' + " ".repeat(2000)]) {
    expect(compileFormula(expr, fields).ok).toBe(false);
  }
});
it("fails safely on zero divisors, oversized strings and budget exhaustion across formulas", () => {
  for (const [expr, values] of [
    ["row.amount / 0.0", { amount: 100 }],
    ["(row.amount / 0.0) > 1.0", { amount: 100 }],
    ['row.name + row.name', { name: "a".repeat(5001) }],
  ] as const) {
    const f = compileFormula(expr, fields);
    if (!f.ok) throw new Error(f.error);
    expect(() => f.run(values, { remaining: 100 })).toThrow();
  }
  const f = compileFormula('size(row.name)', fields);
  if (!f.ok) throw new Error(f.error);
  const budget = { remaining: 8 };
  expect(f.run({ name: "ab" }, budget)).toBe(2);
  expect(() => f.run({ name: "ab" }, budget)).toThrow(/budget/i);
});

it("accepts literal null and preserves CEL short-circuit behavior around invalid numeric operations", () => {
  for (const [expr, expected] of [["null", null], ["false && 1.0 / 0.0 > 1.0", false]] as const) {
    const f = compileFormula(expr, fields);
    if (!f.ok) throw new Error(f.error);
    expect(f.run({}, { remaining: 100 })).toBe(expected);
  }
});

it("rejects unrepresentable constants even when only a comparison result would be displayed", () => {
  for (const expr of ["1e999 > 0.0", "999999999999999999999999 > 0"]) expect(compileFormula(expr, fields).ok).toBe(false);
});

it("charges numeric source text before parsing it, even when its normalized double is tiny", () => {
  const f = compileFormula("row.amount + 1.0", fields);
  if (!f.ok) throw new Error(f.error);
  expect(() => f.run({ amount: " ".repeat(6000) + "2" }, { remaining: 10000 })).toThrow(/budget/i);
  const conversion = compileFormula("double(row.name)", fields);
  if (!conversion.ok) throw new Error(conversion.error);
  expect(() => conversion.run({ name: "0".repeat(3500) + "1" }, { remaining: 10000 })).toThrow(/budget/i);
});

it("accepts the signed 64-bit minimum only under direct unary minus and still charges both nodes", () => {
  const comparison = compileFormula("-9223372036854775808 < 0", fields);
  if (!comparison.ok) throw new Error(comparison.error);
  const budget = { remaining: 5 };
  expect(comparison.run({}, budget)).toBe(true);
  expect(budget.remaining).toBe(0);
  expect(() => comparison.run({}, { remaining: 4 })).toThrow(/budget/i);
  for (const expression of ["9223372036854775808 > 0", "-9223372036854775809 < 0", "-(9223372036854775808 + 0) < 0"]) {
    expect(compileFormula(expression, fields).ok).toBe(false);
  }
  const minimum = compileFormula("-9223372036854775808", fields);
  if (!minimum.ok) throw new Error(minimum.error);
  expect(() => minimum.run({}, { remaining: 100 })).toThrow(/safely representable/);
});
