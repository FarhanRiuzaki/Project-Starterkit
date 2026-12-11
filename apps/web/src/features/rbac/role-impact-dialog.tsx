"use client";

import { useQuery } from "@tanstack/react-query";
import { ConfirmActionDialog, Notice } from "@starterkit/ui/ds";
import { plural } from "@starterkit/ui/lib/format";
import { isSpacePermission } from "@starterkit/shared/permissions";
import type { RoleImpactDto } from "@starterkit/shared/contracts/rbac";
import { api, errorText } from "@/lib/client/api";
import { permissionActionLabel } from "@/lib/shared/categories";
import type { Draft } from "@/lib/shared/matrix";
import { RBAC_KEY, roleImpact } from "@/lib/shared/queries";

function scopedLabel(permission: string): string {
  return `${permissionActionLabel(permission)} (${isSpacePermission(permission) ? "in a space" : "in the app"})`;
}

export function RoleImpactDialog({ id, name, userCount, added, removed, onClose, onConfirm }: Draft & {
  id: string; name: string; userCount: number; onClose: () => void; onConfirm: () => Promise<void>;
}) {
  const body = JSON.stringify({ add: added, remove: removed });
  const preview = useQuery({
    queryKey: [...RBAC_KEY, "impact", id, body],
    queryFn: ({ signal }) => api<RoleImpactDto>(roleImpact(id), { method: "POST", body, signal }),
    refetchOnMount: "always", retry: false,
  });
  // A paused request keeps cached data. Only a successful, finished fetch since this opening can authorize Save.
  const impact = preview.isSuccess && preview.isFetchedAfterMount && preview.fetchStatus === "idle" ? preview.data : undefined;
  const blocked = impact?.blocked ? "Give another active member permission to manage members before saving this change." : undefined;
  return (
    <ConfirmActionDialog open onOpenChange={(open) => { if (!open) onClose(); }} auditFields={false} reasons={[]}
      title={`Save permissions for ${name}`}
      description={`${plural(added.length, "permission", "permissions")} added, ${plural(removed.length, "permission", "permissions")} removed.`}
      lead={preview.isPaused
        ? <Notice tone="warn" live>Reconnect to check role impact before saving.</Notice>
        : preview.error
          ? <Notice tone="warn" live>Couldn&apos;t check the impact. {errorText(preview.error)} <button type="button" className="underline" onClick={() => void preview.refetch()}>Try again</button></Notice>
          : !impact && <Notice tone="progress" live>Checking role impact…</Notice>}
      impact={[
        ...added.map((permission) => `Adds ${scopedLabel(permission)}`),
        ...removed.map((permission) => `Removes ${scopedLabel(permission)}`),
        `${plural(userCount, "app user", "app users")}`,
        ...(impact ? [`${plural(impact.memberCount, "space membership", "space memberships")} across ${plural(impact.spaceCount, "space", "spaces")}`] : []),
      ]}
      unavailableReason={blocked}
      actionLabel="Save permissions" onConfirm={impact && !impact.blocked ? onConfirm : undefined} />
  );
}
