"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { Page } from "@starterkit/shared/contracts/common";
import type { SpaceRoleOptionDto } from "@starterkit/shared/contracts/rbac";
import { spaceRoleOptions } from "@/lib/shared/queries";
import { api, isAccessDenied, isNotFound, retryUnlessNotFound } from "./api";
import { useDebounced } from "./use-debounced";

export function useSpaceRoleOptions(spaceId: string) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const term = search.trim();
  const q = useDebounced(term);
  const { key, url } = spaceRoleOptions(spaceId, q, page);
  const result = useQuery({
    queryKey: key, queryFn: ({ signal }) => api<Page<SpaceRoleOptionDto>>(url, { signal }),
    enabled: q === term, retry: (failures, error) => !isAccessDenied(error) && retryUnlessNotFound(failures, error),
  });
  const revoked = isAccessDenied(result.error) || isNotFound(result.error);
  const data = !revoked && q === term ? result.data : undefined;
  return {
    search, page, setPage, changeSearch: (next: string) => { setSearch(next); setPage(1); },
    data, revoked, error: q === term ? result.error : null, retry: () => void result.refetch(),
  };
}
