"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import type { Page } from "@starterkit/shared/contracts/common";
import type { NotificationDto, NotificationPreferencesDto, NotificationSummaryDto } from "@starterkit/shared/contracts/notifications";
import { NOTIFICATION_LABEL } from "@starterkit/shared/notifications";
import { useDelayedFlag } from "@starterkit/ui/motion";
import { CountBadge, EmptyState, ErrorState, Notice, Segmented, Switch } from "@starterkit/ui/ds";
import { formatDateTimeLong, formatRelative } from "@starterkit/ui/lib/format";
import { Button } from "@starterkit/ui/ui/button";
import { Icon } from "@starterkit/ui/ui/icon";
import { AlertsIcon } from "@starterkit/ui/ui/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@starterkit/ui/ui/popover";
import { toast } from "@starterkit/ui/ui/toast";
import { api, errorText } from "@/lib/client/api";
import { useAuth } from "@/lib/client/auth-context";
import { notificationInbox, NOTIFICATIONS_KEY, NOTIFICATION_PREFERENCES, NOTIFICATION_SUMMARY } from "@/lib/shared/queries";

import { useLiveNotifications } from "./use-live-notifications";

/** Global recipient-owned inbox. Opening the panel never marks unread items as read. */
export function NotificationBell() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<"all" | "unread" | "archived">("unread");
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState<string | null>(null);
  const enabled = !user.mustChangePassword;
  const preferences = useQuery({ queryKey: NOTIFICATION_PREFERENCES.key, queryFn: () => api<NotificationPreferencesDto>(NOTIFICATION_PREFERENCES.url), enabled });
  useLiveNotifications(enabled && preferences.data?.liveUpdates !== false);
  const summary = useQuery({ queryKey: NOTIFICATION_SUMMARY.key, queryFn: () => api<NotificationSummaryDto>(NOTIFICATION_SUMMARY.url), enabled,
    refetchOnWindowFocus: true });
  const read = notificationInbox(state, page);
  const inbox = useQuery({ queryKey: read.key, queryFn: () => api<Page<NotificationDto>>(read.url), enabled: enabled && open,
    refetchOnWindowFocus: true });
  const loading = useDelayedFlag(open && enabled && inbox.isPending);
  const unread = summary.isError ? undefined : summary.data?.unread;
  const ringing = !!unread && preferences.data?.animateBell !== false;
  const label = unread === undefined ? "Notifications" : `Notifications, ${summary.data?.capped ? "99+" : unread} unread`;
  async function refresh() { await qc.invalidateQueries({ queryKey: NOTIFICATIONS_KEY }); }
  async function act(key: string, change: () => Promise<unknown>, after?: () => void) {
    if (busy) return;
    setBusy(key);
    try { await change(); await refresh(); after?.(); }
    catch (e) { toast.error(errorText(e)); await refresh(); }
    finally { setBusy(null); }
  }
  const update = (item: NotificationDto, action: "read" | "unread" | "archive" | "restore", after?: () => void) => act(`${item.id}:${after ? "open" : action}`,
    () => api(`/api/notifications/${encodeURIComponent(item.id)}`, { method: "PATCH", body: JSON.stringify({ action, version: item.version }) }), after);
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <Button variant="secondary" size="icon" data-slot="notification-bell" aria-label={label} title={label} className="relative shrink-0">
        <Icon icon={AlertsIcon} className="size-4" data-notification-ringing={ringing ? "true" : undefined} />
        {!!unread && <span data-slot="notification-count" aria-hidden="true" className="absolute -top-1.5 -right-1.5"><CountBadge className="bg-down-ink text-card">{summary.data?.capped ? "99+" : unread}</CountBadge></span>}
        {summary.isError && <span className="absolute top-0 right-0 size-2 rounded-full bg-degraded-ink" aria-hidden="true" />}
      </Button>
    </PopoverTrigger>
    <PopoverContent aria-label="Notifications" className="grid gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-title-3">Notifications</h2>
        <Button variant="ghost" size="sm" pending={busy === "all"} disabled={!unread || (!!busy && busy !== "all") || !summary.data}
          onClick={() => void act("all", () => api("/api/notifications/read-all", { method: "POST", body: JSON.stringify({ snapshot: summary.data!.snapshot }) }))}>Mark all read</Button>
      </div>
      <Segmented label="Notification filter" value={state} onChange={value => { setState(value); setPage(1); }}
        options={[{ value: "unread", label: "Unread", count: unread }, { value: "all", label: "All" }, { value: "archived", label: "Archived" }]} />
      <div className="scroll-quiet max-h-96 overflow-y-auto rounded-md border border-line bg-card">
        {!enabled ? <div className="p-3"><Notice>Change your password to open your notifications.</Notice></div>
          : inbox.isError || summary.isError ? <ErrorState title="Couldn't load notifications" cause="Try again to get your latest updates." onRetry={() => void refresh()} />
          : !inbox.data ? <div className="min-h-24 p-3">{loading && <Notice tone="progress" live>Loading notifications…</Notice>}</div>
          : inbox.data.items.length === 0 ? <EmptyState icon={AlertsIcon} title={state === "unread" ? "You're all caught up" : "No notifications here"}
            description={state === "unread" ? "New updates will appear here." : "Try another filter to see your updates."} />
          : <ul className="divide-y divide-line">{inbox.data.items.map(item => <li key={item.id} className="grid gap-2 p-3">
            <div className="flex items-start gap-2"><span className={item.readAt ? "mt-1.5 size-1.5 shrink-0 rounded-full bg-line" : "mt-1.5 size-1.5 shrink-0 rounded-full bg-progress-ink"} role="img" aria-label={item.readAt ? "Read" : "Unread"} />
              <div className="grid min-w-0 gap-1"><p className="text-label text-fg">{item.title}</p><p className="text-body-sm wrap-anywhere text-fg-2">{item.body}</p>
                <p className="text-caption text-fg-3">{NOTIFICATION_LABEL[item.category]} · <time dateTime={item.createdAt} title={formatDateTimeLong(Date.parse(item.createdAt))}>{formatRelative(Date.parse(item.createdAt))}</time>{item.spaceName ? ` · ${item.spaceName}` : ""}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-1 pl-3.5">
              {item.href && <Button variant="secondary" size="sm" pending={busy === `${item.id}:open`} disabled={!!busy && busy !== `${item.id}:open`}
                onClick={() => void update(item, "read", () => { setOpen(false); router.push(item.href!); })}>Open</Button>}
              <Button variant="ghost" size="sm" pending={busy === `${item.id}:${item.readAt ? "unread" : "read"}`} disabled={!!busy && !busy.startsWith(item.id)} onClick={() => void update(item, item.readAt ? "unread" : "read")}>{item.readAt ? "Mark unread" : "Mark read"}</Button>
              <Button variant="ghost" size="sm" pending={busy === `${item.id}:${item.archivedAt ? "restore" : "archive"}`} disabled={!!busy && !busy.startsWith(item.id)} onClick={() => void update(item, item.archivedAt ? "restore" : "archive")}>{item.archivedAt ? "Restore" : "Archive"}</Button>
            </div>
          </li>)}</ul>}
      </div>
      {inbox.data && (page > 1 || inbox.data.total > page * inbox.data.pageSize) && <div className="flex items-center justify-between">
        <Button variant="ghost" size="sm" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button><span className="text-caption text-fg-3">Page {page}</span>
        <Button variant="ghost" size="sm" disabled={inbox.data.total <= page * inbox.data.pageSize} onClick={() => setPage(page + 1)}>Next</Button>
      </div>}
      <div className="flex items-center justify-between gap-3 border-t border-line pt-3">
        <span className="text-body-sm text-fg-2">Animate unread bell</span>
        <Switch aria-label="Animate unread bell" checked={preferences.data?.animateBell !== false} disabled={!preferences.data || (!!busy && busy !== "motion")} aria-busy={busy === "motion" || undefined} readOnly={busy === "motion"}
          onChange={() => void act("motion", () => api("/api/notifications/preferences", { method: "PUT", body: JSON.stringify({ ...preferences.data, animateBell: !preferences.data?.animateBell }) }))} />
      </div>
    </PopoverContent>
  </Popover>;
}
