"use client";

import { useQuery } from "@tanstack/react-query";
import type { Page } from "@starterkit/shared/contracts/common";
import type { SpaceRowDto } from "@starterkit/shared/contracts/spaces";
import { MAX_PAGE } from "@starterkit/shared/paging";
import { api, isAccessDenied, isNotFound } from "./api";
import { catalogRead, spaceDetail } from "../shared/queries";

export const accessEnded = (error: unknown) => isAccessDenied(error) || isNotFound(error);
const retry = (attempt: number, error: unknown) => !accessEnded(error) && attempt < 1;
export function useScopedRead<T>(key: readonly string[], path: string, enabled = true) {
  return useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api<T>(path, { signal }),
    enabled,
    retry,
    refetchOnWindowFocus: "always",
  });
}
export function useSpaceAccess(space: string) {
  const read = spaceDetail(space);
  return useScopedRead<SpaceRowDto>(read.key, read.url);
}
/** Follow the same paged catalog until all options are available. A revoked page fails the whole read. */
export function useCatalog<T>(key: readonly string[], path: string, enabled: boolean) {
  const first = catalogRead(key, path);
  const start = useScopedRead<Page<T>>(first.key, first.path, enabled);
  const more = !!start.data && start.data.items.length === start.data.pageSize && start.data.total > start.data.pageSize;
  const rest = useQuery({
    // Keep the catalog mounted during focus or SSE refresh, including the draft it feeds.
    queryKey: [...key, "remaining", path],
    refetchOnWindowFocus: "always",
    enabled: enabled && more && !start.error,
    retry,
    async queryFn({ signal }) {
      const rows: T[] = [];
      for (let page = 2; page <= MAX_PAGE; page++) {
        const result = await api<Page<T>>(catalogRead(key, path, page).path, { signal });
        rows.push(...result.items);
        if (result.items.length < result.pageSize || page * result.pageSize >= result.total) break;
      }
      return rows;
    },
  });
  return {
    data:
      !accessEnded(start.error) && start.data && (!more || (rest.data && !accessEnded(rest.error)))
        ? [...start.data.items, ...(more ? rest.data! : [])]
        : undefined,
    error: start.error ?? (more ? rest.error : null),
    isPending: start.isPending || (more && rest.isPending),
    refetch: async () => {
      const firstPage = await start.refetch();
      if (more && !firstPage.error) await rest.refetch();
      return firstPage;
    },
  };
}
