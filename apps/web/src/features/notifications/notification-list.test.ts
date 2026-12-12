// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { NotificationDto } from "@starterkit/shared/contracts/notifications";
import { NotificationList } from "./notification-list";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root | undefined;
afterEach(async () => { await act(async () => root?.unmount()); document.body.innerHTML = ""; });
const item = (id: string): NotificationDto => ({ id, type: "report.ready", module: "reports", category: "activity", title: `Report ${id}`, body: "Ready to view", href: null, spaceId: null, spaceName: null, createdAt: "2026-12-06T00:00:00Z", readAt: null, archivedAt: null, version: 1 });

it("restores focus after a removed row's mutation finishes enabling the next row", async () => {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  const render = async (items: NotificationDto[], busy: string | null) => act(async () => root!.render(h("div", { role: "dialog" },
    h("button", { role: "tab", "aria-selected": true }, "All"),
    h(NotificationList, { items, busy, now: Date.parse("2026-12-06T01:00:00Z"), onUpdate: vi.fn(), onOpen: vi.fn() }))));
  await render([item("first"), item("next")], null);
  const row = () => document.querySelector<HTMLButtonElement>('[data-slot="notification-open"]')!;
  await act(async () => row().focus());
  await render([item("next")], "first:archive");
  expect(row().disabled).toBe(true);
  await render([item("next")], null);
  expect(document.activeElement).toBe(row());
});
