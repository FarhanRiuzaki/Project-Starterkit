import { CategoryChip } from "@starterkit/ui/ds";
import type { RoleKey } from "@starterkit/shared/spaces";
import { categoryChip } from "@/lib/shared/categories";

/**
 * Role names as category chips; the same role has the same slot everywhere (`CATEGORIES.role`), a role not named there
 * slot 3. `total` > roles.length adds "+N more" (a capped list).
 */
export function RoleChips({ roles, total = roles.length }: { roles: readonly string[]; total?: number }) {
  if (roles.length === 0) return <span className="text-fg-3">No role</span>;
  return (
    <span className="flex flex-wrap items-center gap-1">
      {roles.map((r) => <CategoryChip key={r} label={r} slot={categoryChip("role", r, 3)} />)}
      {total > roles.length && <span className="text-caption text-fg-3">+{total - roles.length} more</span>}
    </span>
  );
}

/** A member's roles in a space, each in its slot of the chip map (`CATEGORIES.spaceRole`). */
export function SpaceRoleChips({ roles, roleNames }: { roles: readonly RoleKey[]; roleNames: readonly string[] }) {
  if (roles.length === 0) return <span className="text-fg-3">No role</span>;
  return <span className="flex flex-wrap items-center gap-1">{roles.map((r, i) => <CategoryChip key={r} label={roleNames[i]!} slot={categoryChip("spaceRole", r)} />)}</span>;
}
