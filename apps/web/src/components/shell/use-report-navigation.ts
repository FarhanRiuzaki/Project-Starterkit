"use client";

import { useQuery } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import type { Page } from "@starterkit/shared/contracts/common";
import type { SpaceRowDto } from "@starterkit/shared/contracts/spaces";
import { api } from "@/lib/client/api";
import { usePrefs } from "@/lib/client/prefs-context";
import { spaceOptions } from "@/lib/shared/queries";

export function useReportNavigation() {
  const { prefs } = usePrefs();
  const current = /^\/spaces\/([^/]+)/.exec(usePathname())?.[1];
  const { key, url } = spaceOptions();
  const spaces = useQuery({ queryKey: key, queryFn: () => api<Page<SpaceRowDto>>(url), refetchOnWindowFocus: "always" });
  const choices = spaces.data?.items ?? [];
  return !spaces.isError && (choices.find(s => s.id === current) ?? choices.find(s => s.id === prefs.space) ?? choices[0])?.can.includes("report.view") === true;
}
