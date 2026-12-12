import type { Page } from "@starterkit/shared/contracts/common";
import type { SpaceRowDto } from "@starterkit/shared/contracts/spaces";
import { MAX_PAGE } from "@starterkit/shared/paging";

type ReportSpace = Pick<SpaceRowDto, "id" | "can">;

export async function resolveReportSpace(current: string | null, remembered: string | null,
  detail: (id: string) => Promise<ReportSpace | null>, list: (page: number) => Promise<Page<ReportSpace>>,
): Promise<string | null> {
  const preferred = current ?? remembered;
  if (preferred) {
    const space = await detail(preferred);
    if (space?.can.includes("report.view")) return space.id;
    if (current) return null;
  }
  for (let page = 1; page <= MAX_PAGE; page++) {
    const { items, total, pageSize } = await list(page);
    const match = items.find(space => space.can.includes("report.view"));
    if (match) return match.id;
    if (items.length < pageSize || page * pageSize >= total) break;
  }
  return null;
}

type Cached<T> = { data?: T; dataUpdatedAt: number; isInvalidated: boolean };
/** Undefined leaves discovery to the full resolver. A null ID is a conclusive permission result. */
export function cachedReportSpace(current: string | null, remembered: string | null,
  first: Cached<Page<ReportSpace>> | undefined, detail: Cached<ReportSpace> | undefined,
): { id: string | null; updatedAt: number } | undefined {
  if (first?.isInvalidated || detail?.isInvalidated) return;
  const preferred = current ?? remembered, page = first?.data;
  let updatedAt = first?.dataUpdatedAt ?? 0;
  if (preferred) {
    const listed = page?.items.find(s => s.id === preferred);
    const fromDetail = detail?.data?.id === preferred && (!listed || detail.dataUpdatedAt >= updatedAt);
    const row = fromDetail ? detail!.data : listed;
    if (!row) return;
    const observedAt = fromDetail ? detail!.dataUpdatedAt : updatedAt;
    if (row.can.includes("report.view")) return { id: row.id, updatedAt: observedAt };
    if (current) return { id: null, updatedAt: observedAt };
    updatedAt = Math.min(updatedAt, observedAt);
  }
  if (!page) return;
  // A newer detail record may have revoked a remembered grant still present in the list.
  const match = page.items.find(s => s.id !== preferred && s.can.includes("report.view"));
  if (match) return { id: match.id, updatedAt };
  if (page.items.length < page.pageSize || page.pageSize >= page.total) return { id: null, updatedAt };
}
