import { describe, expect, it } from "vitest";
import { RoleKey } from "./contracts/rbac";
import { SetSpaceMemberBody } from "./contracts/spaces";
import { isSpacePermission, MODULES } from "./permissions";

describe("space access contracts", () => {
  it("validates stable role keys, including legacy tokens and UUIDs", () => {
    for (const key of ["space_admin", "maker", "checker", "viewer", "018f71a8-aa2a-7a1a-a09a-91dc34b4537e", "a".repeat(40)]) {
      expect(RoleKey.safeParse(key).success).toBe(true);
    }
    expect(RoleKey.safeParse("space:maker").success).toBe(false);
    for (const key of ["", "x", "Space Maker", "A".repeat(40), "a".repeat(41)]) expect(RoleKey.safeParse(key).success).toBe(false);
  });

  it("requires one to twenty distinct role keys", () => {
    const roles = Array.from({ length: 20 }, (_, i) => `role-${i}`);
    expect(SetSpaceMemberBody.safeParse({ roles }).success).toBe(true);
    expect(SetSpaceMemberBody.safeParse({ roles: [] }).success).toBe(false);
    expect(SetSpaceMemberBody.safeParse({ roles: [...roles, "extra"] }).success).toBe(false);
    expect(SetSpaceMemberBody.safeParse({ roles: Array(21).fill("maker") }).success).toBe(false);
    expect(SetSpaceMemberBody.safeParse({ roles: ["maker", "maker"] }).success).toBe(false);
    expect(SetSpaceMemberBody.safeParse({ roles: ["space:maker"] }).success).toBe(false);
  });

  it("classifies permissions using their module scope", () => {
    expect(MODULES.find((module) => module.key === "member")?.scope).toBe("space");
    expect(isSpacePermission("member.manage")).toBe(true);
    expect(isSpacePermission("member.custom_action")).toBe(true);
    for (const name of ["space.manage", "role.edit", "unknown.manage", "member", "member."]) {
      expect(isSpacePermission(name)).toBe(false);
    }
  });
});
