import { useQuery } from "@tanstack/react-query";
import type { Page } from "@starterkit/shared/contracts/common";
import type { SpaceRoleOptionDto } from "@starterkit/shared/contracts/rbac";
import { MAX_PAGE } from "@starterkit/shared/paging";
import { api, isAccessDenied, retryUnlessNotFound } from "@/lib/client/api";
import { WORKFLOW_SPACE_ROLES, workflowSpaceRoles } from "@/lib/shared/queries";

export function useWorkflowSpaceRoles() {
  return useQuery({
    queryKey: WORKFLOW_SPACE_ROLES,
    // Use the catalog for both scopes and labels, including selections already stored in the chain.
    queryFn: async ({ signal }) => {
      const roles = new Map<string, SpaceRoleOptionDto>();
      for (let page = 1; page <= MAX_PAGE; page++) {
        const result = await api<Page<SpaceRoleOptionDto>>(workflowSpaceRoles(page), { signal });
        for (const role of result.items) roles.set(role.key, role);
        if (result.items.length === 0 || page * result.pageSize >= result.total) break;
      }
      return [...roles.values()];
    },
    retry: (failures, error) => !isAccessDenied(error) && retryUnlessNotFound(failures, error),
  });
}
