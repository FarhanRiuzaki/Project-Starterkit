import { describe, expect, it } from "vitest";
import { sweepRadius } from "./theme-sun";

describe("sweepRadius", () => {
  it("reaches the farthest corner of the viewport from the sun", () => {
    expect(sweepRadius(0, 0, 300, 400)).toBe(500);
    expect(sweepRadius(300, 400, 300, 400)).toBe(500);
    expect(sweepRadius(150, 100, 300, 400)).toBe(Math.ceil(Math.hypot(150, 300)));
  });
});
