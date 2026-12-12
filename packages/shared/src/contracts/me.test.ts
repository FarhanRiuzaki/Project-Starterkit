import { describe, expect, it } from "vitest";
import { CreateSavedViewBody, SavedViewListQuery } from "./me";

describe("scoped delivery history views", () => {
  const id = "01940000-0000-7000-8000-000000000001";
  const path = "/spaces/" + id + "/reports/files/" + id;
  function accepts(path: string) {
    return [
      SavedViewListQuery.safeParse({ path }).success,
      CreateSavedViewBody.safeParse({ path, name: "My history", query: "sort=state" }).success,
    ];
  }
  it("saves and lists a canonical file history path", () => {
    expect(path.length).toBe(95);
    expect(accepts(path)).toEqual([true, true]);
  });
  it("keeps the existing general path bound and rejects malformed long routes", () => {
    for (const invalid of [
      "/" + "a".repeat(81),
      path + "x",
      path.replace("7000", "zzzz"),
      path + "?q=a",
      path.replace("/reports/", "/other/"),
    ])
      expect(accepts(invalid)).toEqual([false, false]);
  });
});
