"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import type { Page } from "@starterkit/shared/contracts/common";
import type { SpaceRowDto } from "@starterkit/shared/contracts/spaces";
import { api, isAccessDenied, isNotFound } from "@/lib/client/api";
import { usePrefs } from "@/lib/client/prefs-context";
import { SPACES_KEY, spaceDetail, spaceOptions } from "@/lib/shared/queries";
import { cachedReportSpace, resolveReportSpace, type NavigationCapability } from "@/lib/shared/report-space";

export function useReportSpaceId(capability: NavigationCapability = "report.view") {
  const { prefs } = usePrefs();
  const current = /^\/spaces\/([^/]+)/.exec(usePathname())?.[1]?.toLowerCase() ?? null;
  const qc = useQueryClient(), preferred = (current ?? prefs.space)?.toLowerCase();
  const queryKey = [...SPACES_KEY, "space-navigation", capability, current, prefs.space];
  const seed = cachedReportSpace(current, prefs.space, qc.getQueryState<Page<SpaceRowDto>>(spaceOptions().key),
    preferred ? qc.getQueryState<SpaceRowDto>(spaceDetail(preferred).key) : undefined, capability);
  const result = useQuery({ queryKey, initialData: seed?.id, initialDataUpdatedAt: seed?.updatedAt,
    queryFn: ({ signal }) => resolveReportSpace(current, prefs.space, async id => {
      try { return await api<SpaceRowDto>(spaceDetail(id).url, { signal }); }
      catch (e) { if (isAccessDenied(e) || isNotFound(e)) return null; throw e; }
    }, page => {
      const options = spaceOptions(page);
      const load = () => api<Page<SpaceRowDto>>(options.url, { signal });
      // On first discovery, reuse the fresh hydrated list. Focus and grant invalidations reauthorize every page.
      return qc.getQueryState(queryKey)?.dataUpdatedAt ? load() : qc.fetchQuery({ queryKey: options.key, queryFn: load });
    }, capability),
    refetchOnWindowFocus: "always" });
  return result.isError ? null : result.data ?? null;
}

export function useReportNavigation(capability: NavigationCapability = "report.view") {
  return useReportSpaceId(capability) !== null;
}
