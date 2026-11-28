import { describe, expect, it } from "vitest";
import { DAYBREAK as D, hexToRgb, planDaybreak, stageAt } from "./daybreak-plan";

describe("daybreak plan", () => {
  const people = planDaybreak();

  it("is the same picture every time", () => {
    expect(planDaybreak()).toEqual(people);
  });

  it("fills every team's ring with distinct places", () => {
    for (let team = 0; team < D.hubs.length; team++) {
      const members = people.filter((p) => p.team === team);
      expect(members).toHaveLength(D.members);
      expect(new Set(members.map((p) => p.slot.map((v) => v.toFixed(3)).join()))).toHaveProperty("size", D.members);
      for (const p of members) expect(Math.hypot(p.slot[0] - D.hubs[team]![0], p.slot[1] - D.hubs[team]![1])).toBeCloseTo(D.ring, 6);
    }
  });

  it("comes in from and leaves to the team's own side, past the reach", () => {
    for (const p of people) {
      const side = Math.sign(D.hubs[p.team]![0]);
      expect(p.from[0]).toBe(side * D.reach);
      expect(p.to[0]).toBe(side * D.reach);
      expect(Math.abs(p.from[1])).toBeLessThanOrEqual(D.spread);
      expect(Math.abs(p.to[1])).toBeLessThanOrEqual(D.spread);
    }
  });

  it("loops without a seam: everyone is away where their loop wraps, and the clock's wrap changes nothing", () => {
    expect(D.walkIn + D.stay + D.walkOut).toBeLessThan(D.cycle);
    for (const p of people) {
      expect(stageAt({ offset: 0 }, D.cycle - 0.01).stage).toBe("away");
      expect(stageAt(p, 0)).toEqual(stageAt(p, D.cycle));
      expect(stageAt(p, 3.7).stage).toBe(stageAt(p, 3.7 + D.cycle * 5).stage);
    }
  });

  it("keeps most places filled at any moment, never all of one team away", () => {
    for (let t = 0; t < D.cycle; t += 0.5) {
      const here = people.filter((p) => stageAt(p, t).stage === "stay").length;
      expect(here).toBeGreaterThanOrEqual(people.length * 0.5);
      for (let team = 0; team < D.hubs.length; team++) {
        expect(people.filter((p) => p.team === team && stageAt(p, t).stage === "stay").length).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("reads token colours", () => {
    expect(hexToRgb("#ffa928")).toEqual([1, 169 / 255, 40 / 255]);
    expect(hexToRgb("#fff")).toEqual([1, 1, 1]);
    expect(hexToRgb("oklch(0.7 0.1 80)")).toBeNull();
  });
});
