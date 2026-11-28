import { describe, expect, it } from "vitest";
import { destinationScope } from "./page-scope";

describe("destinationScope", () => {
  it("uses the navigation's organization destinations, including their new subpages", () => {
    for (const path of ["/", "/users", "/roles", "/permissions", "/projects", "/users/new", "/projects/a/edit", "/workflows/rules", "/integrations/calls", "/audit/activity"]) {
      expect(destinationScope(path, null), path).toBe("Organization-wide");
      expect(destinationScope(path, { id: "one", name: "Remembered space" }), path).toBe("Organization-wide");
    }
  });
  it("names only the guarded space in this route, never a remembered or previous space", () => {
    expect(destinationScope("/spaces/one/members", { id: "one", name: "One space" })).toBe("Space: One space");
    expect(destinationScope("/spaces/two/members", { id: "two", name: "Another space" })).toBe("Space: Another space");
    expect(destinationScope("/spaces/two/members", { id: "one", name: "One space" })).toBeNull();
    expect(destinationScope("/spaces/two/members", null)).toBeNull();
  });
  it("leaves unknown, no-space, personal and mixed-scope destinations unlabelled", () => {
    for (const path of ["/unknown", "/users-other", "/spaces", "/spaces/one/unknown", "/me", "/me/security", "/ds", "/approvals", "/approvals/request"]) {
      expect(destinationScope(path, null), path).toBeNull();
    }
  });
});
