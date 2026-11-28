/**
 * The pure part of the sign-in backdrop ("Daybreak", `daybreak-field.ts`): the teams, the places on their rings, and
 * when each place's person walks in, stays and walks out. Every person runs on the same loop with their own offset,
 * and is absent (off at the page's side) where the loop wraps, so the picture never resets. No three, no DOM:
 * unit-tested in `daybreak-plan.test.ts`. Decoration only: the people are made up, never real data.
 */

/** The scene's own clock, in seconds, and its layout in world units (the floor is x across, z toward the viewer). */
export const DAYBREAK = {
  seed: 1306,
  /** One person's loop: walk in, stay, walk out, then a moment away before the next arrival. */
  cycle: 34,
  walkIn: 5,
  stay: 22,
  walkOut: 5,
  /** Teams: their centres between the headline and the form, members on a ring around each. */
  hubs: [[-1.05, -1.7], [1.05, -1.7], [-0.9, 1.5], [0.9, 1.5]] as const,
  members: 7,
  ring: 0.46,
  /** People come in from, and leave to, |x| = `reach` on their team's side, at a depth inside ±`spread`. */
  reach: 13,
  spread: 6,
} as const;

export type XZ = readonly [number, number];
export type Person = {
  team: number;
  from: XZ;
  slot: XZ;
  to: XZ;
  /** Added to the clock: where in their own loop this person is at clock 0. */
  offset: number;
  /** Phase of the activity pulse along their link, 0–1. */
  pulse: number;
};
export type Stage = "in" | "stay" | "out" | "away";

/** Deterministic picks (mulberry32): the same picture every visit. */
export function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const D = DAYBREAK;
const mod = (x: number, m: number) => ((x % m) + m) % m;

/** Where a person is in their own loop at clock t, and which stage that is. The shader mirrors this. */
export function stageAt(person: Pick<Person, "offset">, t: number): { tau: number; stage: Stage } {
  const tau = mod(t + person.offset, D.cycle);
  const stage: Stage = tau < D.walkIn ? "in" : tau < D.walkIn + D.stay ? "stay" : tau < D.walkIn + D.stay + D.walkOut ? "out" : "away";
  return { tau, stage };
}

export function planDaybreak(seed: number = D.seed): Person[] {
  const rand = seeded(seed);
  const people: Person[] = [];
  D.hubs.forEach(([hx, hz], team) => {
    const side = Math.sign(hx);
    const turn = rand() * Math.PI * 2;
    for (let k = 0; k < D.members; k++) {
      const a = turn + (k / D.members) * Math.PI * 2;
      // Arrivals spread evenly round the loop, and each team a little out of step with the others.
      const offset = mod(((k + team * 0.37) / D.members) * D.cycle + (rand() - 0.5) * 1.6, D.cycle);
      people.push({
        team,
        from: [side * D.reach, (rand() * 2 - 1) * D.spread],
        slot: [hx + Math.cos(a) * D.ring, hz + Math.sin(a) * D.ring],
        to: [side * D.reach, (rand() * 2 - 1) * D.spread],
        offset,
        pulse: rand(),
      });
    }
  });
  return people;
}

/** "#ffa928" or "#fa2" → [r, g, b] in 0–1; anything else → null (the colour stays as it was). */
export function hexToRgb(value: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (!m) return null;
  const h = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join("") : m[1]!;
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
}
