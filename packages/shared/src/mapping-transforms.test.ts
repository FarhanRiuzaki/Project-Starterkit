import { expect, it } from "vitest";
import { applyTransform, major } from "./mapping-transforms";
import { Transform } from "./contracts/mappings";
import type { DataField } from "./data-fields";

const price: DataField = { key: "price", label: "Price", type: "text", sensitive: false, money: { currency: "KWD", exponent: 3 } };

it("formats signed exact minor units with half-up rounding in both directions", () => {
  expect(major("900719925474099301", 2, 2)).toBe("9007199254740993.01");
  expect(major("-12345", 3, 2)).toBe("-12.35");
  expect(major("-4", 3, 2)).toBe("0.00");
  expect(major("150", 0, 2)).toBe("150.00");
  expect(applyTransform("9007199254740993.1235", { kind: "moneyMinor" }, price)).toBe("9007199254740993124");
  expect(applyTransform("-0.0005", { kind: "moneyMinor" }, price)).toBe("-1");
  expect(() => applyTransform(1.1, { kind: "moneyMinor" }, price)).toThrow();
  expect(() => applyTransform("10", { kind: "moneyMajor", decimals: 2 })).toThrow();
});

it("defaults only null or blank, and preserves exact text precision for abs", () => {
  const d = { kind: "default", value: "fallback" } as const;
  for (const v of [0, false, "0"]) expect(applyTransform(v, d)).toBe(v);
  for (const v of [null, "", " "]) expect(applyTransform(v, d)).toBe("fallback");
  expect(applyTransform("-9007199254740993.01", { kind: "abs" })).toBe("9007199254740993.01");
  expect(applyTransform(-3, { kind: "abs" })).toBe(3);
});

it("pads and truncates by Unicode code point on either side", () => {
  expect(applyTransform("🍊ab", { kind: "truncate", side: "right", width: 2 })).toBe("🍊a");
  expect(applyTransform("ab🍊", { kind: "truncate", side: "left", width: 2 })).toBe("b🍊");
  for (const side of ["left", "right"] as const) {
    expect(applyTransform("A", { kind: "pad", side, width: 3, fill: "🍊" })).toBe(side === "left" ? "🍊🍊A" : "A🍊🍊");
  }
  expect(Transform.safeParse({ kind: "truncate", side: "left", width: 201 }).success).toBe(false);
  expect(Transform.safeParse({ kind: "evaluate", code: "1" }).success).toBe(false);
});

it("uses explicit zones for instants and preserves calendar dates", () => {
  const date = Transform.parse({ kind: "date", pattern: "yyyy-MM-dd" });
  expect(applyTransform("2025-02-01T22:00:00Z", date)).toBe("2025-02-02");
  const local = { kind: "date", pattern: "dd/MM/yyyy", timeZone: "America/New_York" } as const;
  expect(applyTransform("2025-02-01T02:00:00Z", local)).toBe("31/01/2025");
  expect(applyTransform("2024-02-29", local)).toBe("29/02/2024");
  for (const v of ["2025-02-29", "2025-02-30T01:00:00Z", "2025-01-01T14:00:00"]) {
    expect(() => applyTransform(v, local)).toThrow();
  }
  expect(Transform.safeParse({ ...local, timeZone: "Missing/Zone" }).success).toBe(false);
});
