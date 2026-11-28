import { describe, expect, it } from "vitest";
import { fitSections, learnedHeights, learnShape, shapeKey } from "./page-shape";
import type { Section } from "./route-skeleton";

const SHAPE: readonly Section[] = [
  { kind: "header", h: 68 },
  { kind: "kpi", h: 130, count: 4 },
  { kind: "panels", panels: [[6, 300], [6, 280]] },
  { kind: "table", chrome: 144, rows: "page", rowHeight: 56 },
];

describe("learned loading shapes", () => {
  it("keys a page by its address, search included", () => {
    expect(shapeKey("/users", "")).toBe("/users");
    expect(shapeKey("/users", "pageSize=25")).toBe("/users?pageSize=25");
  });

  it("hands back heights only for the width they were measured at", () => {
    learnShape("/x", 1440, [50, 300]);
    expect(learnedHeights("/x", 1440)).toEqual([50, 300]);
    expect(learnedHeights("/x", 390)).toBeNull();
    expect(learnedHeights("/never", 1440)).toBeNull();
  });

  it("gives every section its measured height, a row of panels the row's height, a table its whole height", () => {
    expect(fitSections(SHAPE, [50.4, 140, 320, 286])).toEqual([
      { kind: "header", h: 50 },
      { kind: "kpi", h: 140, count: 4 },
      { kind: "panels", panels: [[6, 320], [6, 320]] },
      { kind: "table", chrome: 144, rows: "page", rowHeight: 56, h: 286 },
    ]);
  });

  it("keeps the listed heights without a measurement, or when the page's sections don't pair with the shape's", () => {
    expect(fitSections(SHAPE, null)).toBe(SHAPE);
    expect(fitSections(SHAPE, [50, 300])).toBe(SHAPE);
  });
});
