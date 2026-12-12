"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ActionMenu, activeElement, ColumnsMenu, DataTable, FilterLayout, FilterSurface, focusBack, Notice, Panel, StatusChip, Toolbar } from "@starterkit/ui/ds";
import { HEALTH } from "@starterkit/ui/lib/status";
import { Button } from "@starterkit/ui/ui/button";
import { Icon } from "@starterkit/ui/ui/icon";
import { AddIcon, UsersIcon } from "@starterkit/ui/ui/icons";
import { NotFoundCard } from "@/components/not-found-card";
import { SavedViewsMenu } from "@/components/saved-views-menu";
import { PageHeader } from "@/components/shell/page-header";
import { api, errorText, isAccessDenied, isNotFound } from "@/lib/client/api";
import { toast } from "@starterkit/ui/ui/toast";
import { useQueryClient } from "@tanstack/react-query";
import type { Page } from "@starterkit/shared/contracts/common";
import type { SpaceDto, SpaceMemberDto, SpaceRowDto } from "@starterkit/shared/contracts/spaces";
import { spaceMore } from "./space-settings";
import { useAuth } from "@/lib/client/auth-context";
import { useTableQuery } from "@/lib/client/use-table-query";
import { SPACE_ACTION } from "@starterkit/shared/spaces";
import { activityInvestigationHref } from "@/lib/shared/activity-links";
import { SPACE_MEMBERS, spaceDetail, spaceOptions } from "@/lib/shared/queries";
import { MEMBER_COLUMNS } from "./member-columns";
import { SPACES_KEY, useSpace } from "./use-spaces";
import { statusTone } from "@/lib/shared/categories";

/** The member dialogs load on click, outside the page's first load (route budget); the import starts on the first press or focus in the page. */
const loadDialogs = () => import("./member-dialogs");
const AddMemberDialog = dynamic(() => loadDialogs().then((m) => m.AddMemberDialog), { ssr: false });
const ChangeRolesDialog = dynamic(() => loadDialogs().then((m) => m.ChangeRolesDialog), { ssr: false });
const RemoveMemberDialog = dynamic(() => loadDialogs().then((m) => m.RemoveMemberDialog), { ssr: false });
const SpaceSettingsDialog = dynamic(() => import("./space-settings-dialog").then((m) => m.SpaceSettingsDialog), { ssr: false });
const preloadDialogs = () => void loadDialogs();

const FILTER_DEFAULTS = { q: "" };
const FILTER_FIELDS = [{ key: "q", label: "Search" }] as const;
const LEGEND = [{ health: statusTone("active"), label: "Active", description: "Can sign in." }, { health: statusTone("inactive"), label: "Inactive", description: HEALTH.stopped.description }];

/**
 * The page prefetches this space and its first page of members. A holder of member.manage here or global space.manage
 * sees Add member, the row actions Change roles and Remove from space, and the space's ⋯ actions (settings, archive).
 */
export function MembersPage({ id }: { id: string }) {
  const { can } = useAuth();
  const router = useRouter();
  const spaceQuery = useSpace(id);
  const space = spaceQuery.data;
  const t = useTableQuery<SpaceMemberDto, { q: string }>(SPACE_MEMBERS(id));
  const name = space?.name ?? "";
  const manage = can("space.manage") || (space?.can.includes(SPACE_ACTION.manageMembers) ?? false);
  type Open = { kind: "add" } | { kind: "roles" | "remove"; member: SpaceMemberDto };
  const [dialog, setDialog] = useState<Open | null>(null);
  const [settings, setSettings] = useState(false);
  const [deniedSpace, setDeniedSpace] = useState<{ id: string } | null>(null);
  const qc = useQueryClient();
  // Focus goes back to what opened the dialog: the row's menu button (its item is gone by then) or Add member; the
  // next row's actions (or the list) when that row was removed (AGENTS.md: focus in a row that goes away moves to the next row).
  const origin = useRef<HTMLElement | null>(null);
  const rowIndex = useRef(0);
  const open = (d: Open) => {
    origin.current = document.querySelector<HTMLElement>('[data-slot="action-menu-trigger"][aria-expanded="true"]') ?? activeElement();
    const tr = origin.current?.closest("tr[data-key]");
    rowIndex.current = tr ? [...tr.parentElement!.children].indexOf(tr) : 0;
    setDialog(d);
  };
  const close = () => setDialog(null);
  // The removed row is gone by now (the dialog closes after the list refreshed), so `origin` is unusable and the fallbacks apply: the
  // row that took its place, else the one before it, else the list.
  const returnFocus = () => {
    const n = document.querySelectorAll("tr[data-key]").length;
    focusBack(origin.current, document, { fallbacks: [
      `tr[data-key]:nth-child(${Math.min(rowIndex.current + 1, Math.max(n, 1))}) [data-slot="action-menu-trigger"]`,
      '[role="region"][aria-label^="Members,"]',
    ] });
  };
  const accessLost = () => {
    setDeniedSpace({ id });
    setDialog(null);
  };
  const catalogDenied = deniedSpace?.id === id;
  const revoked = catalogDenied || [spaceQuery.error, t.query.error].some((error) => isAccessDenied(error) || isNotFound(error));
  useEffect(() => {
    if (!revoked) return;
    void qc.invalidateQueries({ queryKey: spaceOptions().key });
    router.refresh();
  }, [qc, revoked, router]);
  const membersUrl = t.selectionContext.pageKey;
  useEffect(() => {
    if (!deniedSpace || deniedSpace.id !== id) return;
    const controller = new AbortController();
    const detail = spaceDetail(id);
    const memberKey = [SPACE_MEMBERS(id).key, membersUrl];
    // Recovery requires two new successful reads for this denial and current page. Cache hydration,
    // placeholder rows and requests started before the denial cannot authorize showing the roster.
    void Promise.all([
      qc.cancelQueries({ queryKey: detail.key, exact: true }),
      qc.cancelQueries({ queryKey: memberKey, exact: true }),
    ]).then(async () => {
      if (controller.signal.aborted) return;
      const [freshSpace, freshMembers] = await Promise.all([
        api<SpaceRowDto>(detail.url, { signal: controller.signal }),
        api<Page<SpaceMemberDto>>(membersUrl, { signal: controller.signal }),
      ]);
      if (controller.signal.aborted) return;
      qc.setQueryData(detail.key, freshSpace);
      qc.setQueryData(memberKey, freshMembers);
      setDeniedSpace(previous => previous === deniedSpace ? null : previous);
    }).catch(() => { /* Keep protected data hidden when either confirmation fails. */ });
    return () => controller.abort();
  }, [deniedSpace, id, membersUrl, qc]);
  if (revoked) {
    return <div className="grid min-h-[50vh] place-items-center"><NotFoundCard /></div>;
  }
  const canAssign = manage && !!space;

  const setStatus = async (status: SpaceDto["status"]) => {
    await api<SpaceDto>(`/api/spaces/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ status }) });
    toast(status === "archived" ? `Archived ${name}.` : `Unarchived ${name}.`);
    await qc.invalidateQueries({ queryKey: SPACES_KEY });
  };
  const more = space ? spaceMore(space, manage, {
    settings: () => setSettings(true),
    archive: () => setStatus("archived"),
    unarchive: () => { setStatus("active").catch((e: unknown) => toast.error(errorText(e))); },
  }) : [];

  if (space?.can.includes("member.manage") && can("integration.manage")) more.push({ label:"Connector bindings",menuOnly:true,href:`/spaces/${encodeURIComponent(id.toLowerCase())}/mappings/bindings` });
  return (
    <div className="grid gap-section" onPointerDown={manage ? preloadDialogs : undefined} onFocus={manage ? preloadDialogs : undefined}>
      <PageHeader title="Members" more={more.length ? more : undefined}
        status={space?.status === "archived" ? <StatusChip health={statusTone("archived")} label="Archived" /> : undefined}
        description="People in this space and their roles."
        actions={canAssign ? <Button variant="create-solid" onClick={() => open({ kind: "add" })}><Icon icon={AddIcon} />Add member</Button> : undefined} />
      <FilterSurface>
      {t.staleError && <Notice tone="warn" live>Couldn&apos;t refresh the members; showing the ones loaded before. {errorText(t.staleError)}</Notice>}
      {t.viewNotRemembered && <Notice>This filter selection works at this URL, but is too long to remember in navigation. Save a named view to reopen it.</Notice>}
      <FilterLayout search={{ key: "q", label: "Search members", placeholder: "Name or username" }} busy={t.paging.busy} values={{ q: t.state.q }} defaults={FILTER_DEFAULTS} fields={FILTER_FIELDS}
        onApply={(values, options) => t.set(values, options)} filters={() => null}>
      {({ summary }) => <Panel toolbar={<Toolbar end={<><SavedViewsMenu /><ColumnsMenu columns={MEMBER_COLUMNS} hidden={t.hidden} onChange={t.setHidden} /></>}>{null}</Toolbar>}
        flush icon={UsersIcon} title="All members" count={t.count} legend={LEGEND}
        description={can("role.view") ? <>View the permissions for each role on the <Link className="underline" href="/roles">Roles</Link> page.</> : undefined}>
        {summary}
        <DataTable label="Members" rowHeight="identity" columns={MEMBER_COLUMNS} hidden={t.hidden} rows={t.rows} rowKey={(m) => m.userId} loading={t.loading}
          sort={t.sort} onSortChange={t.onSortChange} paging={t.paging}
          error={t.loadError ? { title: "Couldn't load members", cause: errorText(t.loadError), onRetry: () => void t.query.refetch() } : null}
          empty={t.state.q
            ? { icon: UsersIcon, title: "No members match", description: "Change the search, or clear it to see every member." }
            : { icon: UsersIcon, title: "No members yet", description: "Add an active member with permission to manage members to get this space started." }}
          rowActions={can("audit.view") || canAssign ? (m) => (
            <ActionMenu label={`Actions for ${m.name} (${m.username})`} actions={[
                ...(can("audit.view") ? [{ id: "activity", label: "View activity", onSelect: () => router.push(activityInvestigationHref("range=90d", { actorId: m.userId })) }] : []),
                ...(canAssign ? [
                  { id: "roles", label: "Change roles", onSelect: () => open({ kind: "roles", member: m }) },
                  { id: "remove", label: "Remove from space", destructive: true, onSelect: () => open({ kind: "remove", member: m }) },
                ] : []),
              ]} />
          ) : undefined} />
      </Panel>}
      </FilterLayout>
      </FilterSurface>
      {space && canAssign && dialog?.kind === "add" && <AddMemberDialog space={space} onClose={close} returnFocus={returnFocus} onAccessLost={accessLost} />}
      {space && canAssign && dialog?.kind === "roles" && (
        <ChangeRolesDialog space={space} member={dialog.member} onClose={close} returnFocus={returnFocus} onAccessLost={accessLost} />
      )}
      {space && canAssign && dialog?.kind === "remove" && <RemoveMemberDialog space={space} member={dialog.member} onClose={close} returnFocus={returnFocus} />}
      {space && settings && <SpaceSettingsDialog space={space} onClose={() => setSettings(false)} />}
    </div>
  );
}
