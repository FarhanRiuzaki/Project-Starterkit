import { describe, expect, it, vi } from "vitest";
import { cachedReportSpace, resolveReportSpace } from "./report-space";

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

it("hydrates only conclusive visibility, retaining the permission evidence time", async () => {
  const incomplete = { data: await list(1), dataUpdatedAt: 110, isInvalidated: false };
  const complete = { ...incomplete, data: { page: 1, pageSize: 100, total: 2, items: [denied, allowed] } };
  expect(cachedReportSpace(null, null, complete, undefined)).toEqual({ id: allowed.id, updatedAt: 110 });
  expect(cachedReportSpace(null, null, incomplete, undefined)).toBeUndefined();
  expect(cachedReportSpace(null, "unlisted", complete, undefined)).toBeUndefined();
  expect(cachedReportSpace(denied.id, allowed.id, complete, undefined)).toEqual({ id: null, updatedAt: 110 });
  const revoked = { data: { id: allowed.id, can: [] }, dataUpdatedAt: 120, isInvalidated: false };
  expect(cachedReportSpace(null, allowed.id, complete, revoked)).toEqual({ id: null, updatedAt: 110 });
  expect(cachedReportSpace(allowed.id, null, complete, revoked)).toEqual({ id: null, updatedAt: 120 });
  expect(cachedReportSpace(null, null, { ...complete, isInvalidated: true }, undefined)).toBeUndefined();
});

it("resolves the mapping grant independently and normalizes uppercase UUID preferences",async()=>{
  const id="ab000001-0000-4000-a000-000000000001";
  const row={id,can:["mapping.view"]};
  const first={items:[row],total:1,pageSize:15,page:1};
  expect(await resolveReportSpace(null,id.toUpperCase(),async key=>key===id?row:null,async()=>first,"mapping.view")).toBe(id);
  expect(cachedReportSpace(id.toUpperCase(),null,{data:first,dataUpdatedAt:10,isInvalidated:false},undefined,"mapping.view")?.id).toBe(id);
});
