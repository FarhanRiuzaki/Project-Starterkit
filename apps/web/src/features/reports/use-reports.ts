"use client";

import { useQuery } from "@tanstack/react-query";
import type { Page } from "@starterkit/shared/contracts/common";
import type { SpaceRowDto } from "@starterkit/shared/contracts/spaces";
import type { ReportDatasetDto } from "@starterkit/shared/contracts/reports";
import { api, isAccessDenied, isNotFound } from "@/lib/client/api";
import { reportDatasets, spaceDetail } from "@/lib/shared/queries";

export const accessLost = (error: unknown) => isAccessDenied(error) || isNotFound(error);

export function useReportRead<T>(read: { key: readonly string[]; path: string }, enabled = true) {
  return useQuery({ queryKey: read.key, queryFn: ({ signal }) => api<T>(read.path, { signal }), enabled,
    retry: (n, e) => n < 1 && !isAccessDenied(e) && !isNotFound(e), refetchOnWindowFocus: "always" });
}

export function useReportAccess(space: string) {
  const read = spaceDetail(space);
  const query = useReportRead<SpaceRowDto>({ key: read.key, path: read.url });
  const can = accessLost(query.error) ? [] : query.data?.can ?? [];
  const open = query.data?.status === "active";
  return { canView: can.includes("report.view"), canEdit: open && can.includes("report.edit"),
    canGenerate: open && can.includes("report.generate"), canDownload: can.includes("report.download"),
    canFull: can.includes("report.download_full"), loading: query.isPending, error: query.error, retry: () => void query.refetch() };
}
export const useDatasets = (space: string, enabled = true) => useReportRead<Page<ReportDatasetDto>>(reportDatasets(space), enabled);
export const reportHref = (space: string) => `/spaces/${encodeURIComponent(space)}/reports`;
