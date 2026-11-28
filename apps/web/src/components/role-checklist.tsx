"use client";

import { useId } from "react";
import { Checkbox } from "@starterkit/ui/ds";
import { LAST_SPACE_ADMIN, ROLE_DESCRIPTION, ROLE_LABEL, SPACE_ROLES, type SpaceRole } from "@starterkit/shared/spaces";

/** The reason `role` can't be toggled, or null: Space admin while the member is the space's only active one. */
const lockOf = (role: SpaceRole, lockedSpaceAdmin: boolean): string | null => (role === "space_admin" && lockedSpaceAdmin ? LAST_SPACE_ADMIN : null);

/** `value` with `role` toggled, in SPACE_ROLES order; a locked role stays as it is, so the PUT never changes it. */
export function toggleRole(value: readonly SpaceRole[], role: SpaceRole, lockedSpaceAdmin: boolean): SpaceRole[] {
  if (lockOf(role, lockedSpaceAdmin)) return [...value];
  return SPACE_ROLES.filter((r) => (r === role ? !value.includes(r) : value.includes(r)));
}

/**
 * The space roles with their descriptions, for the spaces and users features. Space admin is read-only when
 * `lockedSpaceAdmin` (the member is the space's only active space admin; the dialog says why in full).
 */
export function RoleChecklist({ legend, value, onChange, lockedSpaceAdmin }: {
  legend: string; value: readonly SpaceRole[]; onChange: (roles: SpaceRole[]) => void; lockedSpaceAdmin: boolean;
}) {
  const ids = useId();
  return (
    <fieldset className="grid min-w-0 gap-3">
      <legend className="mb-3 text-label text-fg">{legend}</legend>
      {SPACE_ROLES.map((role) => {
        const reason = lockOf(role, lockedSpaceAdmin);
        const id = `${ids}-${role}`;
        return (
          <div key={role} className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2">
            <Checkbox id={id} label={ROLE_LABEL[role]} checked={value.includes(role)} reason={reason ?? undefined} onToggle={() => onChange(toggleRole(value, role, lockedSpaceAdmin))} />
            <label htmlFor={id} className={reason ? "grid gap-0.5 pt-1 text-fg-3" : "grid cursor-pointer gap-0.5 pt-1"}>
              <span className="text-body">{ROLE_LABEL[role]}</span>
              <span className="text-caption text-fg-3">{ROLE_DESCRIPTION[role]}</span>
            </label>
          </div>
        );
      })}
    </fieldset>
  );
}
