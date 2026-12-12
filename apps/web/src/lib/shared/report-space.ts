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
