"use client";

import { selectionValues } from "@starterkit/shared/filter-selection";
import { useQueryClient } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { ActionMenu, ColumnsMenu, DataTable, FilterLayout, FilterSurface, Notice, Panel, Toolbar, useTableSelection } from "@starterkit/ui/ds";
import { formatNumber } from "@starterkit/ui/lib/format";
import { HEALTH } from "@starterkit/ui/lib/status";
import { Button } from "@starterkit/ui/ui/button";
import { Icon } from "@starterkit/ui/ui/icon";
import { Skeleton } from "@starterkit/ui/ui/skeleton";
import { ActiveUserIcon, AddIcon, ErrorIcon, KeyIcon, UsersIcon, CloseIcon } from "@starterkit/ui/ui/icons";
import { toast } from "@starterkit/ui/ui/toast";
import { SavedViewsMenu } from "@/components/saved-views-menu";
import { PageHeader } from "@/components/shell/page-header";
import { api, errorText } from "@/lib/client/api";
import { useAuth } from "@/lib/client/auth-context";
import { useTableQuery } from "@/lib/client/use-table-query";
import type { UserRowDto } from "@starterkit/shared/contracts/users";
import { BULK_ALL_MAX } from "@/lib/shared/bulk";
import { USER_STATUSES, type UserFilters, USERS } from "@/lib/shared/queries";
import type { Pending } from "./users-action-dialog";
import { userColumns } from "./user-columns";
import { patchUserCache, USERS_KEY, protection, rankBlock, useLastSuperadminId, useRoleNames } from "./use-users";
import { statusTone } from "@/lib/shared/categories";

const FILTER_DEFAULTS: UserFilters = { q: "", role: "", status: "" };
const FILTER_FIELDS = [{ key: "q", label: "Search" }, { key: "role", label: "Role", multiple: true }, { key: "status", label: "Status", multiple: true, format: (value: string) => value === "active" ? "Active" : "Inactive" }] as const;
/** The table names the view it shows, as the sidebar's Users children do (the page bar already says "Users"). */
const VIEW_TITLE: Record<(typeof USER_STATUSES)[number], string> = { "": "All users", active: "Active users", inactive: "Inactive users" };
const LEGEND = [{ health: statusTone("active"), label: "Active", description: "Can sign in." }, { health: statusTone("inactive"), label: "Inactive", description: HEALTH.stopped.description }];

/**
 * The confirm dialog is opened on click only: its own chunk, out of the route's first load (AGENTS.md §9). The import
 * starts on the first press or focus in the page (intent), so it is there by the time a dialog opens.
 */
const loadDialog = () => import("./users-action-dialog");
const UsersActionDialog = dynamic(() => loadDialog().then((m) => m.UsersActionDialog), { ssr: false });
const preloadDialog = () => void loadDialog();

const UsersFilters = dynamic(() => import("./users-filters").then(m => m.UsersFilters), {
  ssr: false, // rendered only inside the filter panel, which loads in the browser on open
  loading: () => <div role="status" className="grid gap-4"><span className="sr-only">Loading filter fields…</span><Skeleton className="h-8" /><Skeleton className="h-8" /><Skeleton className="h-20" /></div>,
});

export function UsersPage() {
  const { user: me, perms, can } = useAuth();
  const qc = useQueryClient();
  const router = useRouter();
  const t = useTableQuery<UserRowDto, UserFilters>(USERS);
  const f = t.state;
  const roles = useRoleNames();
  const lastSuperId = useLastSuperadminId();
  const selection = useTableSelection({ ...t.selectionContext, keys: t.rows.map(u => u.id) });
  const everyMatch = selection.scope.kind === "all";
  const [pending, setPending] = useState<Pending | null>(null);
  const [role, setRole] = useState("");
  const [changing, setChanging] = useState<string | null>(null);
  const [pendingOn, setPendingOn] = useState(selection.revision);
  if (pendingOn !== selection.revision || (pending && selection.pending)) {
    setPendingOn(selection.revision);
    if (pending) setPending(null);
  }

  const rows = t.rows;
  const canAct = can("user.edit") || can("user.delete");
  const filtered = f.q !== "" || f.role !== "" || f.status !== "";
  const set = t.set;
  const allOn = selection.allOn;
  const total = t.total ?? 0;
  const columns = useMemo(() => userColumns(), []);

  const refresh = () => qc.invalidateQueries({ queryKey: USERS_KEY });

  async function confirm() {
    const p = pending!;
    const dialog = await loadDialog();
    if (!selection.isCurrent(pendingOn)) throw new Error("The results changed. Select the current rows and try again.");
    if (p.kind === "one" && p.action === "deactivate") { await setStatus(p.user, false, true); return; }
    await dialog.confirmUserAction(p, role);
    if (p.kind === "bulk") selection.clear();
    await refresh();
  }

  // Deactivating confirms first (row ⋯ menu, ui-standard §5b); activating runs at once. The result toast offers Undo.
  // Optimistic: the row's status changes at once and goes back if the server refuses (in the dialog: its error there).
  async function setStatus(u: UserRowDto, active: boolean, inDialog = false) {
    setChanging(u.id);
    const restore = await patchUserCache(qc, u.id, { isActive: active });
    try {
      await api(`/api/users/${u.id}/status`, { method: "POST", body: JSON.stringify({ active }) });
      if (active) toast(`Activated ${u.name}.`);
      else toast.undo(`Deactivated ${u.name}.`, () => void setStatus(u, true), { description: "Their sessions ended. Undo lets them sign in again." });
    } catch (e) { restore(); if (inDialog) throw e; toast.error(errorText(e)); }
    finally { setChanging(null); void refresh(); }
  }

  const ids = selection.scope.kind === "page" ? [...selection.scope.ids] : [];
  // What a bulk button acts on: the picked rows, or every match ("Select all N users"; the list's own search and filters).
  const scope = everyMatch
    ? { ids: [], count: total, filter: { ...(f.q ? { q: f.q } : {}), ...(f.role ? { role: selectionValues(f.role) } : {}), ...(f.status ? { status: selectionValues(f.status) } : {}) } }
    : { ids, count: ids.length };

  return (
    <div className="grid gap-section" onPointerDown={preloadDialog} onFocus={preloadDialog}>
      <PageHeader title="Users" description="Accounts that can sign in, their roles and status."
        actions={can("user.create") ? <Button variant="create-solid" asChild><Link href="/users/new"><Icon icon={AddIcon} />Create user</Link></Button> : undefined} />
      <FilterSurface>
      {t.staleError && <Notice tone="warn" live>Couldn&apos;t refresh the users; showing the ones loaded before. {errorText(t.staleError)}</Notice>}
      {t.viewNotRemembered && <Notice>This filter selection works at this URL, but is too long to remember in navigation. Save a named view to reopen it.</Notice>}
      <FilterLayout busy={t.paging.busy} values={{ q: f.q, role: f.role, status: f.status }} defaults={FILTER_DEFAULTS} fields={FILTER_FIELDS}
        onApply={(values, options) => set(values, options)} description="Narrow this list to the people you need."
        filters={(draft, patch) => <UsersFilters draft={draft} patch={patch} facets={t.facets} />}>
      {({ summary }) => <Panel flush icon={UsersIcon} title={VIEW_TITLE[(selectionValues(f.status).length === 1 ? selectionValues(f.status)[0] : "") as keyof typeof VIEW_TITLE]} count={t.count} description="Select rows for bulk actions" legend={LEGEND}
          toolbar={<Toolbar end={<><SavedViewsMenu /><ColumnsMenu columns={columns} hidden={t.hidden} onChange={t.setHidden} /></>}>
            {canAct && rows.length > 0 && <label className="flex items-center gap-2 text-body-sm text-fg-2 md:hidden"><input type="checkbox" disabled={selection.pending} checked={allOn} onChange={selection.togglePage} className="size-4 cursor-pointer accent-primary" />Select page</label>}
          </Toolbar>}
          bulk={canAct ? { active: selection.scope.count > 0, pending: selection.pending, controls: <>
            <div className="flex min-w-0 flex-1 basis-full items-center gap-1 max-md:min-h-11 md:basis-48">
            <label className="flex min-w-0 flex-1 items-center gap-2 text-body-sm text-fg-2">
              <input type="checkbox" className="size-4 shrink-0 cursor-pointer accent-primary" checked={allOn} onChange={selection.togglePage} />
              <span className="truncate" title={everyMatch ? `All ${formatNumber(total)} selected · matching current filters` : `${selection.scope.count} selected · on this page`}>
                {everyMatch ? `All ${formatNumber(total)} selected · matching current filters` : `${selection.scope.count} selected · on this page`}
              </span>
            </label>
            {allOn && total > rows.length && (everyMatch
              ? <Button size="sm" variant="link" className="min-w-0 max-w-40" onClick={selection.selectPage}><span className="truncate">Select this page only</span></Button>
              : total <= BULK_ALL_MAX
                ? <Button size="sm" variant="link" className="min-w-0 max-w-40" onClick={selection.selectAll}><span className="truncate">Select all {formatNumber(total)} users</span></Button>
                : <span className="min-w-0 max-w-40 truncate text-caption text-fg-3" title={`Up to ${formatNumber(BULK_ALL_MAX)} users at a time. Narrow the search or filters to select them all.`}>Up to {formatNumber(BULK_ALL_MAX)} users at a time. Narrow the search or filters to select them all.</span>)}
            </div>
            <div className="flex shrink-0 items-center gap-1 max-md:min-h-11">
              {can("user.edit") && <>
                <Button size="sm" variant="secondary" onClick={() => setPending({ kind: "bulk", action: "activate", ...scope })}><Icon icon={ActiveUserIcon} />Activate</Button>
                <Button size="sm" variant="caution" onClick={() => setPending({ kind: "bulk", action: "deactivate", ...scope })}><Icon icon={ErrorIcon} />Deactivate</Button>
                <Button size="sm" variant="secondary" className="max-xl:hidden" onClick={() => { setRole(roles.more ? "" : roles.names[0] ?? ""); setPending({ kind: "bulk", action: "assignRole", ...scope }); }}><Icon icon={KeyIcon} />Assign role</Button>
              </>}
              {can("user.delete") && <Button size="sm" variant="destructive" className="max-xl:hidden" onClick={() => setPending({ kind: "bulk", action: "delete", ...scope })}>Delete</Button>}
              {selection.scope.count > 0 && <div className="xl:hidden"><ActionMenu label="More bulk actions" unavailableReason={selection.pending ? "Wait for the current results." : undefined} actions={[
                ...(can("user.edit") ? [{ id: "role", label: "Assign role", onSelect: () => { setRole(roles.more ? "" : roles.names[0] ?? ""); setPending({ kind: "bulk", action: "assignRole", ...scope }); } }] : []),
                ...(can("user.delete") ? [{ id: "delete", label: "Delete", destructive: true, onSelect: () => setPending({ kind: "bulk", action: "delete", ...scope }) }] : []),
              ]} /></div>}
              <Button size="icon-sm" variant="ghost" aria-label="Clear selection" title="Clear selection" onClick={selection.clear}><Icon icon={CloseIcon} /></Button>
            </div>
          </> } : undefined}>
        {summary}
        <DataTable label="Users" rowHeight="identity" columns={columns} hidden={t.hidden} rows={rows} rowKey={(u) => u.id} loading={t.loading}
          selection={canAct ? selection : undefined} rowLabel={(u) => u.name} sort={t.sort} onSortChange={t.onSortChange} paging={t.paging}
          error={t.loadError ? { title: "Couldn't load users", cause: errorText(t.loadError), onRetry: () => void t.query.refetch() } : null}
          empty={filtered
            ? { icon: UsersIcon, title: "No users match", description: "Change the search or filters, or clear them to see every user." }
            : { icon: UsersIcon, title: "No users yet", description: "Users appear here after you create them." }}
          rowActions={(u) => {
            const block = protection(u, me.id, perms, lastSuperId);
            const rank = rankBlock(u, perms);
            // Every row action is an item of the row's ⋯ menu, each with its reason when blocked (ui-standard §5b).
            const busy = changing === u.id;
            // While the change runs the row already shows its new status (optimistic): the item keeps naming the action in flight.
            const wasActive = busy ? !u.isActive : u.isActive;
            return <ActionMenu label={`Actions for ${u.name}`} actions={[
              { id: "open", label: "View user", onSelect: () => router.push(`/users/${u.id}`) },
              ...(can("user.edit") ? [{ id: "edit", label: "Edit user", disabled: !!rank, hint: rank ?? undefined, onSelect: () => router.push(`/users/${u.id}/edit`) }] : []),
              ...(can("user.edit") ? [wasActive
                ? { id: "status", label: busy ? "Deactivating…" : "Deactivate user", destructive: true, disabled: !!block || busy, hint: block ?? undefined, onSelect: () => setPending({ kind: "one", action: "deactivate", user: u }) }
                : { id: "status", label: busy ? "Activating…" : "Activate user", disabled: !!rank || busy, hint: rank ?? undefined, onSelect: () => void setStatus(u, true) }] : []),
              ...(can("user.delete") ? [{ id: "delete", label: "Delete user", destructive: true, disabled: !!block, hint: block ?? undefined, onSelect: () => setPending({ kind: "one", action: "delete", user: u }) }] : []),
            ]} />;
          }} />
      </Panel>}
      </FilterLayout>
      </FilterSurface>
      {pending && <UsersActionDialog pending={pending} role={role} onRole={setRole} roles={roles} onClose={() => setPending(null)} onConfirm={confirm} />}
    </div>
  );
}
