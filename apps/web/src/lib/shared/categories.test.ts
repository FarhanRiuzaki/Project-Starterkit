import { describe, expect, it } from "vitest";
import { SPACE_ROLES } from "@starterkit/shared/spaces";
import { CATEGORIES, categoryChip, STATUS_TONE, statusChip, statusChips, statusTone } from "./categories";

describe("status tones: one map from a status's meaning to its chip colour", () => {
  it("success, healthy, active, done green; error, failed, timeout, refused red; warning, degraded, stale, late amber", () => {
    for (const m of ["success", "healthy", "active", "done"] as const) expect(statusTone(m), m).toBe("healthy");
    for (const m of ["error", "failed", "timeout", "refused"] as const) expect(statusTone(m), m).toBe("down");
    for (const m of ["warning", "degraded", "stale", "late"] as const) expect(statusTone(m), m).toBe("degraded");
  });
  it("nothing, idle, skipped, inactive, archived grey; in progress, queued, sending, open blue", () => {
    for (const m of ["nothing", "idle", "skipped", "inactive", "archived"] as const) expect(statusTone(m), m).toBe("stopped");
    for (const m of ["in_progress", "queued", "sending", "open"] as const) expect(statusTone(m), m).toBe("progress");
  });
  it("each meaning has exactly one tone; statusChip pairs it with the words", () => {
    expect(new Set(Object.keys(STATUS_TONE)).size).toBe(Object.keys(STATUS_TONE).length);
    // green = it worked or it is done; a new problem is never green
    expect(STATUS_TONE).not.toHaveProperty("new");
    expect(statusChip("active", "Active")).toEqual({ health: "healthy", label: "Active" });
  });
});

describe("categories (design-system §5.8): one slot per categorical value, never a status colour", () => {
  it("roles: Superadmin violet, Admin blue, Viewer neutral; another role the caller's fallback", () => {
    expect(["Superadmin", "Admin", "Viewer"].map((r) => categoryChip("role", r))).toEqual([4, 1, "neutral"]);
    expect(categoryChip("role", "Auditor", 3)).toBe(3);
  });
  it("space roles: each role its own hue, Viewer neutral; every space role is in the map", () => {
    expect(SPACE_ROLES.map((r) => categoryChip("spaceRole", r))).toEqual(["violet", "teal", "pink", "neutral"]);
    expect(Object.keys(CATEGORIES.spaceRole).sort()).toEqual([...SPACE_ROLES].sort());
    expect(categoryChip("spaceRole", "owner")).toBe("neutral");
  });
  it("within a set every value but the neutral one has a slot of its own", () => {
    for (const [domain, map] of Object.entries(CATEGORIES)) {
      const slots = Object.values(map).filter((s) => s !== "neutral");
      expect(new Set(slots).size, domain).toBe(slots.length);
    }
  });
  it("an unknown value is neutral", () => {
    expect(categoryChip("role", "Something new")).toBe("neutral");
  });
});

describe("statusChips: a domain's colour and words on one row", () => {
  it("the caller passes the domain key only; the meaning and the label come from the same row", () => {
    const chip = statusChips<"ok" | "bad">({ ok: ["success", "Answered"], bad: ["failed", "Failed"] });
    expect(chip("ok")).toEqual({ health: "healthy", label: "Answered" });
    expect(chip("bad")).toEqual({ health: "down", label: "Failed" });
  });
});
