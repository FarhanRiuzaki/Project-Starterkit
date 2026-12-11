import { describe, expect, it } from "vitest";
import { sameRoles } from "./member-dialogs";

describe("membership role changes", () => {
  it("compares the selected keys as a set, including custom keys", () => {
    const custom = "c9be7fb4-9bd9-46a5-934f-eb9d4e45257f";
    expect(sameRoles(["maker", custom], [custom, "maker"])).toBe(true);
    expect(sameRoles(["maker", custom], ["checker", custom])).toBe(false);
    expect(sameRoles(["maker"], ["maker", custom])).toBe(false);
  });
});
