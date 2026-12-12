import { describe, expect, it } from "vitest";
import { notificationGroups } from "./notification-groups";

describe("notificationGroups", () => {
  it("groups by the app's calendar day, including midnight across UTC dates, preserving server order", () => {
    const today = { id: "new", createdAt: "2026-12-05T18:00:00Z" };
    const earlier = { id: "old", createdAt: "2026-12-05T16:59:59Z" };
    const midnight = { id: "midnight", createdAt: "2026-12-05T17:00:00Z" };
    expect(notificationGroups([today, midnight, earlier], Date.parse("2026-12-05T19:00:00Z")))
      .toEqual([{ label: "Today", items: [today, midnight] }, { label: "Earlier", items: [earlier] }]);
  });
  it("omits empty groups and retains generic notifications from any module", () => {
    expect(notificationGroups([], Date.now())).toEqual([]);
    const item = { createdAt: "2026-01-01T00:00:00Z", module: "new-module" };
    expect(notificationGroups([item], Date.parse("2026-12-06T00:00:00Z")))
      .toEqual([{ label: "Earlier", items: [item] }]);
  });
});
