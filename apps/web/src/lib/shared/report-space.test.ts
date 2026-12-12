import { describe, expect, it, vi } from "vitest";
import { resolveReportSpace } from "./report-space";

const allowed = { id: "authorized", can: ["report.view"] };
const denied = { id: "metadata-only", can: [] };
const list = (page: number) => Promise.resolve({ page, pageSize: 100, total: 101, items: page === 1 ? Array.from({ length: 100 }, () => denied) : [allowed] });

describe("report navigation", () => {
  it("resolves the current scope directly and never borrows another space's grants", async () => {
    const pages = vi.fn(list);
    expect(await resolveReportSpace(allowed.id, null, async () => allowed, pages)).toBe(allowed.id);
    expect(await resolveReportSpace(denied.id, allowed.id, async () => denied, pages)).toBeNull();
    expect(pages).not.toHaveBeenCalled();
  });
  it("uses an authorized remembered space, then searches all visible pages when it is unavailable", async () => {
    const pages = vi.fn(list);
    expect(await resolveReportSpace(null, allowed.id, async () => allowed, pages)).toBe(allowed.id);
    expect(pages).not.toHaveBeenCalled();
    expect(await resolveReportSpace(null, "missing", async () => null, pages)).toBe(allowed.id);
    expect(pages.mock.calls).toEqual([[1], [2]]);
  });
});
