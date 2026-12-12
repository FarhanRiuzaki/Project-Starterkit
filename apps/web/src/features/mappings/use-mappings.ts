"use client";

import type { MappingSourceDto } from "@starterkit/shared/contracts/mappings";
import type { ConnectorBindingDto } from "@starterkit/shared/contracts/integrations";
import { useAuth } from "@/lib/client/auth-context";
import { accessEnded, useCatalog, useScopedRead, useSpaceAccess } from "@/lib/client/use-space-catalog";
import { bindingPath, mappingRoot, MAPPINGS_KEY } from "@/lib/shared/queries";

export function useMappingAccess(space: string) {
  const auth = useAuth();
  const query = useSpaceAccess(space);
  const rights = accessEnded(query.error) ? [] : (query.data?.can ?? []);
  const active = query.data?.status === "active";
  return {
    query,
    auth,
    view: rights.includes("mapping.view"),
    edit: active && rights.includes("mapping.edit"),
    publish: active && rights.includes("mapping.publish"),
    test: active && rights.includes("mapping.test"),
    bindings: rights.includes("member.manage") && auth.can("integration.manage"),
    active,
  };
}
export function useMappingCatalog(space: string, enabled: boolean) {
  const sources = useCatalog<MappingSourceDto>(MAPPINGS_KEY, `${mappingRoot(space)}/sources`, enabled);
  const bindings = useCatalog<ConnectorBindingDto>(MAPPINGS_KEY, bindingPath(space), enabled);
  return { sources, bindings };
}
export const useMappingRead = <T>(path: string, enabled: boolean) => useScopedRead<T>([...MAPPINGS_KEY, path], path, enabled);
