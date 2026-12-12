"use client";

import { useEffect, useRef } from "react";
import type { NotificationDto } from "@starterkit/shared/contracts/notifications";
import { NOTIFICATION_LABEL } from "@starterkit/shared/notifications";
import { cn } from "@starterkit/ui/lib/cn";
import { formatDateTimeLong, formatRelative } from "@starterkit/ui/lib/format";
import { Button } from "@starterkit/ui/ui/button";
import { Icon } from "@starterkit/ui/ui/icon";
import { ActivityIcon, AlertsIcon, ArrowRightIcon, CheckIcon, CloseIcon, ResetIcon, SecureIcon, WaitIcon } from "@starterkit/ui/ui/icons";
import { notificationGroups } from "./notification-groups";

const CATEGORY_ICON = { action_required: WaitIcon, activity: ActivityIcon, system: AlertsIcon, security: SecureIcon };
export type InboxAction = "read" | "unread" | "archive" | "restore";

/** Generic rows: no module-specific business actions or assumed actor identities. */
export function NotificationList({ items, busy, onUpdate, onOpen, now }: {
  items: NotificationDto[]; busy: string | null; now: number;
  onUpdate: (item: NotificationDto, action: InboxAction) => void;
  onOpen: (item: NotificationDto) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const focused = useRef<string | null>(null);
  useEffect(() => {
    if (busy || !focused.current || items.some(item => item.id === focused.current)) return;
    const panel = list.current?.closest('[role="dialog"]');
    // A removed row must not leave keyboard users on the document body. Never steal focus from another control.
    if (document.activeElement === document.body) {
      (list.current?.querySelector<HTMLButtonElement>('[data-slot="notification-open"]')
        ?? panel?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]'))?.focus();
    }
    focused.current = null;
  }, [items, busy]);
  return <div ref={list} className="grid gap-2 py-2">
    {notificationGroups(items, now).map(group => <section key={group.label} aria-label={group.label}>
      <h3 className="px-4 py-2 text-caption text-fg-3">{group.label}</h3>
      <ul>{group.items.map(item => <li key={item.id} data-slot="notification-row" onFocusCapture={() => { focused.current = item.id; }}
        className="group/notification flex items-start gap-1 px-2 py-1">
        <Button variant="ghost" data-slot="notification-open" pending={busy === `${item.id}:open`}
          disabled={!!busy && busy !== `${item.id}:open`} aria-description={item.readAt ? "Read notification" : "Unread notification"} aria-label={`${item.href ? "Open" : item.readAt ? "Read" : "Mark read"}: ${item.title}`}
          className="h-auto min-w-0 flex-1 items-start justify-start gap-3 px-2 py-2 text-left whitespace-normal"
          onClick={() => onOpen(item)}>
          <span className="grid size-8 shrink-0 place-items-center rounded-full border border-line bg-tray text-fg-2" aria-hidden="true">
            <Icon icon={CATEGORY_ICON[item.category]} className="size-4" />
          </span>
          <span className="grid min-w-0 gap-1">
            <span className={cn("text-body wrap-anywhere transition-colors duration-(--dur-fast)", item.readAt ? "text-fg-2" : "font-medium text-fg")}>{item.title}</span>
            <span className="text-body-sm font-normal wrap-anywhere text-fg-2">{item.body}</span>
            <span className="text-caption font-normal wrap-anywhere text-fg-3">
              <time dateTime={item.createdAt} title={formatDateTimeLong(Date.parse(item.createdAt))}>{formatRelative(Date.parse(item.createdAt), now)}</time>
               · <span className="capitalize">{item.module.replace(/[-_]/g, " ")}</span>{` · ${NOTIFICATION_LABEL[item.category]}`}{item.spaceName ? ` · ${item.spaceName}` : ""}
            </span>
            {item.category === "action_required" && item.href && <span className="mt-1 inline-flex items-center gap-1.5 text-label text-fg">Review details <Icon icon={ArrowRightIcon} className="size-3.5" /></span>}
          </span>
        </Button>
        <div className="flex shrink-0 flex-col items-center gap-1 pt-2">
          <Button variant="ghost" size="icon-sm" aria-label={item.readAt ? "Mark unread" : "Mark read"} title={item.readAt ? "Mark unread" : "Mark read"}
            pending={busy === `${item.id}:${item.readAt ? "unread" : "read"}`} disabled={!!busy && !busy.startsWith(item.id)}
            onClick={() => onUpdate(item, item.readAt ? "unread" : "read")}>
            <span className="relative grid size-4 place-items-center" aria-hidden="true">
              <Icon icon={CheckIcon} className={cn("absolute size-3.5 text-fg-3 transition-opacity duration-(--dur-fast)", item.readAt ? "opacity-100" : "opacity-0")} />
              <span className={cn("size-2 rounded-full bg-progress-ink transition-opacity duration-(--dur-fast)", item.readAt ? "opacity-0" : "opacity-100")} />
            </span>
            <span className="sr-only">{item.readAt ? "Read" : "Unread"}</span>
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={item.archivedAt ? "Restore" : "Archive"} title={item.archivedAt ? "Restore notification" : "Archive notification"}
            pending={busy === `${item.id}:${item.archivedAt ? "restore" : "archive"}`} disabled={!!busy && !busy.startsWith(item.id)}
            onClick={() => onUpdate(item, item.archivedAt ? "restore" : "archive")}>
            <Icon icon={item.archivedAt ? ResetIcon : CloseIcon} className="size-3.5 text-fg-3" />
          </Button>
        </div>
      </li>)}</ul>
    </section>)}
  </div>;
}
