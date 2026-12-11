"use client";

import { useMemo } from "react";
import { PermissionMatrix } from "@/components/permission-matrix";
import { type Edit, permissionGroups } from "@/lib/shared/matrix";

/** Each scope has its own grid and bulk controls. Both edit the same role. */
export function PermissionGroups({ name, catalog, value, allowed, onChange }: {
  name: string; catalog: readonly string[]; value: ReadonlySet<string>; allowed: ReadonlySet<string>; onChange?: (edit: Edit) => void;
}) {
  const groups = useMemo(() => permissionGroups(catalog), [catalog]);
  return (
    <div className="grid min-w-0">
      {groups.map((group) => (
        <section key={group.scope} className="grid min-w-0 border-t border-line">
          <div className="px-card py-3">
            <h3 className="text-title-2 text-fg">{group.title}</h3>
            <p className="text-body-sm text-fg-2">{group.scope === "app"
              ? "Applies when a user holds this role in the app."
              : "Applies in each space where a member holds this role."}</p>
          </div>
          <PermissionMatrix label={`Permissions of ${name} · ${group.title}`} value={value} allowed={allowed}
            catalog={group.catalog} modules={group.modules} onChange={onChange} />
        </section>
      ))}
    </div>
  );
}
