"use client";

import { useId, useLayoutEffect, useState } from "react";
import { Failure, Field, Notice, Pagination } from "@starterkit/ui/ds";
import { useDelayedFlag } from "@starterkit/ui/motion";
import { Input } from "@starterkit/ui/ui/input";
import { Skeleton } from "@starterkit/ui/ui/skeleton";
import { BRAND } from "@starterkit/shared/brand";
import { MAX_PAGE } from "@starterkit/shared/paging";
import { useSpaceRoleOptions } from "@/lib/client/use-space-role-options";
import { SPACE_ROLE_PAGE_SIZE } from "@/lib/shared/queries";
import { permissionActionLabel } from "@/lib/shared/categories";
import { SpaceRoleChips } from "./role-chips";
import { RoleChecklist } from "./role-checklist";

const MAX_ROLES = 20;

/** Search and page through the current catalog without losing selections on other pages. */
export function SpaceRolePicker({ spaceId, legend, value, onChange, initialNames, onAccessLost }: {
  spaceId: string; legend: string; value: readonly string[]; onChange: (roles: string[]) => void; initialNames?: readonly string[];
  onAccessLost?: () => void;
}) {
  const id = useId();
  const picker = useSpaceRoleOptions(spaceId);
  const [names, setNames] = useState(() => new Map(value.map((key, i) => [key, initialNames?.[i] ?? key])));
  const { data, error, revoked } = picker;
  // A Members dialog and its roster share the catalog's visibility guard. Hide both before painting a denial.
  useLayoutEffect(() => {
    if (revoked) onAccessLost?.();
  }, [revoked, onAccessLost]);
  const loading = !data && !error;
  const showLoading = useDelayedFlag(loading);
  const options = data?.items.map((role) => {
    const grants = role.can.map(permissionActionLabel);
    const limit = value.length >= MAX_ROLES && !value.includes(role.key);
    return {
      key: role.key, name: role.name,
      description: grants.join(", ") || (role.assignable ? "Can be selected as an approver in this space." : undefined),
      reason: role.assignable ? (limit ? "Pick up to 20 roles." : undefined) : role.blockedReason ?? "This role can't be assigned here.",
    };
  });
  return (
    <div className="grid min-w-0 gap-3">
      <Field id={id} label="Search roles">
        <Input id={id} type="search" placeholder="Role name" value={picker.search} maxLength={200} disabled={revoked}
          onChange={(e) => picker.changeSearch(e.target.value)} autoComplete="off" />
      </Field>
      {revoked ? <Notice tone="warn" live>You no longer have access to roles in this space.</Notice>
        : error && !data ? <Failure title="Couldn't load roles" error={error} source={BRAND.name} onRetry={picker.retry} />
        : <>
          {error && <Notice tone="warn" live>Couldn&apos;t refresh roles. Showing the last results. <button type="button" className="underline" onClick={picker.retry}>Try again</button></Notice>}
          {loading && (
            <div aria-busy="true" className="grid gap-3">
              <span className="sr-only" role="status">Loading roles</span>
              <Skeleton className={showLoading ? "h-8" : "invisible h-8"} />
              <Skeleton className={showLoading ? "h-8" : "invisible h-8"} />
            </div>
          )}
          {options?.length ? <RoleChecklist legend={legend} options={options} value={value} onChange={(next) => {
            setNames((previous) => new Map([...previous, ...options.map(({ key, name }) => [key, name] as const)]));
            onChange(next);
          }} /> : data && (
            <p role="status" className="text-body-sm text-fg-2">{picker.search ? "No roles match. Try another name." : "No roles are available in this space."}</p>
          )}
          {data && data.total > SPACE_ROLE_PAGE_SIZE && <Pagination label="Roles" page={picker.page} pageSize={SPACE_ROLE_PAGE_SIZE}
            total={data.total} totalCapped={data.totalCapped} maxPage={MAX_PAGE} onPageChange={picker.setPage} />}
          {value.length > 0 && <div className="grid gap-1" aria-live="polite">
            <span className="text-caption text-fg-2">Selected roles</span>
            <SpaceRoleChips roles={value} roleNames={value.map((key) => options?.find((option) => option.key === key)?.name ?? names.get(key) ?? key)} />
          </div>}
        </>}
    </div>
  );
}
