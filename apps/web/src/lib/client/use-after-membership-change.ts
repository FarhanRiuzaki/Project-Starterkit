import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { RBAC_KEY, SPACES_KEY, WORKFLOW_SPACE_ROLES } from "@/lib/shared/queries";

/** Membership changes also affect role usage, role delegation and the signed-in layout. */
export function useAfterMembershipChange() {
  const qc = useQueryClient();
  const router = useRouter();
  return async () => {
    await Promise.all([SPACES_KEY, RBAC_KEY, WORKFLOW_SPACE_ROLES].map((queryKey) => qc.invalidateQueries({ queryKey })));
    router.refresh();
  };
}
