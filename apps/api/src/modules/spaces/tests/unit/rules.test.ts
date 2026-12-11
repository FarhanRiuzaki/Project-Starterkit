import { describe, expect, it } from "bun:test";
import { SPACE_ROLES } from "@starterkit/shared/spaces";
import { isSpaceRole } from "../../rules";

describe("isSpaceRole", () => {
  it("the four roles, nothing else", () => {
    expect(SPACE_ROLES).toEqual(["space_admin", "maker", "checker", "viewer"]);
    expect(SPACE_ROLES.every(isSpaceRole)).toBe(true);
    for (const x of ["Space_Admin", "admin", "", " viewer", null, undefined, 1, ["viewer"], "toString", "constructor"]) expect(isSpaceRole(x)).toBe(false);
  });
});
