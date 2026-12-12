"use client";

import { useQuery } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import type { Page } from "@starterkit/shared/contracts/common";
import type { SpaceRowDto } from "@starterkit/shared/contracts/spaces";
import { api, isAccessDenied, isNotFound } from "@/lib/client/api";
import { usePrefs } from "@/lib/client/prefs-context";
import { SPACES_KEY, spaceDetail, spaceOptions } from "@/lib/shared/queries";
import { resolveReportSpace } from "@/lib/shared/report-space";

export function useReportSpaceId() {
  const { prefs } = usePrefs();
  const current = /^\/spaces\/([^/]+)/.exec(usePathname())?.[1] ?? null;
  const result = useQuery({ queryKey: [...SPACES_KEY, "report-navigation", current, prefs.space],
    queryFn: ({ signal }) => resolveReportSpace(current, prefs.space, async id => {
      try { return await api<SpaceRowDto>(spaceDetail(id).url, { signal }); }
      catch (e) { if (isAccessDenied(e) || isNotFound(e)) return null; throw e; }
    }, page => api<Page<SpaceRowDto>>(spaceOptions(page).url, { signal })),
    refetchOnWindowFocus: "always" });
  return result.isError ? null : result.data ?? null;
}

export function useReportNavigation() {
  return useReportSpaceId() !== null;
}
