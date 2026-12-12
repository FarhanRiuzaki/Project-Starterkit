import { expect, test } from "@playwright/test";
import type { NotificationDto } from "@starterkit/shared/contracts/notifications";
import AxeBuilder from "@axe-core/playwright";
import { AUTH_STATE } from "./global-setup";
import { csrfOf, settleAnimations } from "./helpers";

test.use({ storageState: AUTH_STATE });
for (const reduced of [false, true]) test(`global notification bell delivers workflow updates${reduced ? " with reduced motion" : " with continuous motion"}`, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference", colorScheme: reduced ? "dark" : "light" });
  await page.addInitScript(theme => localStorage.setItem("theme", theme), reduced ? "dark" : "light");
  await page.goto("/workflows");
  const headers = { "x-csrf-token": await csrfOf(page) };
  const summary = await (await page.request.get("/api/notifications/summary")).json();
  await page.request.post("/api/notifications/read-all", { headers, data: { snapshot: summary.snapshot } });
  await page.reload();
  const bell = page.locator('[data-slot="notification-bell"]');
  await expect(bell).toBeVisible();
  const order = await bell.evaluate(el => {
    const search = document.querySelector('[aria-label="Go to a page or task"]');
    return !!search && !!(search.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  expect(order).toBe(true);
  await expect.poll(async () => {
    const bellSize = await bell.boundingBox();
    const searchSize = await page.getByRole("button", { name: "Go to a page or task" }).boundingBox();
    return bellSize && searchSize ? Math.abs(bellSize.height - searchSize.height) : Infinity;
  }).toBeLessThan(0.1);
  const name = `Notification flow ${Date.now()}`;
  const created = await page.request.post("/api/workflows", { headers, data: { spec: { name, levels: [{ name: "Review", groups: [{ roles: ["Admin"], users: [], need: { kind: "any" } }] }] } } });
  expect(created.status()).toBe(201);
  const { id } = await created.json();
  expect((await page.request.post(`/api/workflows/${id}/draft/submit`, { headers })).ok()).toBe(true);
  expect((await page.request.post(`/api/workflows/${id}/review/approve`, { headers, data: { override: true, comment: "E2E notification delivery" } })).ok()).toBe(true);
  try {
    await expect(bell).toHaveAccessibleName(/Notifications, [1-9].* unread/, { timeout: 30_000 });
    await expect(bell.locator('[data-slot="notification-count"]')).toBeVisible();
    const ringing = bell.locator("svg");
    await expect.poll(() => ringing.evaluate(el => getComputedStyle(el).animationName)).toBe(reduced ? "none" : "notification-ring");
    await bell.click();
    const panel = page.getByRole("dialog", { name: "Notifications", exact: true });
    await expect(panel.getByText(name, { exact: false })).toBeVisible();
    await expect(bell.locator('[data-slot="notification-count"]')).toBeVisible();
    await expect(panel.getByRole("tab", { name: "All", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(panel.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
    if (!reduced) {
      await panel.getByRole("button", { name: "Notification settings", exact: true }).click();
      await panel.getByRole("switch", { name: "Animate unread bell" }).click();
      await expect.poll(() => ringing.evaluate(el => getComputedStyle(el).animationName)).toBe("none");
      await panel.getByRole("switch", { name: "Animate unread bell" }).click();
      await expect.poll(() => ringing.evaluate(el => getComputedStyle(el).animationName)).toBe("notification-ring");
      await panel.getByRole("button", { name: "Notification settings", exact: true }).click();
    }
    await settleAnimations(page);
    expect((await new AxeBuilder({ page }).include('[data-slot="popover-content"]').analyze()).violations).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await panel.screenshot({ path: test.info().outputPath("notification-inbox.png") });
    await panel.getByRole("tab", { name: "Unread" }).click();
    const row = panel.getByRole("listitem").filter({ hasText: name });
    await row.getByRole("button", { name: "Mark read", exact: true }).click();
    await expect(row).toHaveCount(0);
    await expect(panel.getByRole("tab", { name: "Unread" })).toBeFocused();
    await expect(bell.locator('[data-slot="notification-count"]')).toHaveCount(0);
    await expect.poll(() => ringing.evaluate(el => getComputedStyle(el).animationName)).toBe("none");
    await panel.getByRole("tab", { name: "All", exact: true }).click();
    await expect(row).toBeVisible();
    await row.getByRole("button", { name: "Mark unread", exact: true }).click();
    await expect(bell.locator('[data-slot="notification-count"]')).toBeVisible();
    await row.getByRole("button", { name: "Archive", exact: true }).click();
    await expect(row).toHaveCount(0);
    await expect(panel.locator('[data-slot="notification-open"]').first()).toBeFocused();
    await panel.getByRole("tab", { name: "Archived", exact: true }).click();
    await row.getByRole("button", { name: "Restore", exact: true }).click();
    await panel.getByRole("tab", { name: "Unread" }).click();
    await expect(row).toBeVisible();
    await panel.getByRole("button", { name: "Mark all read", exact: true }).click();
    await expect(bell.locator('[data-slot="notification-count"]')).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(bell).toBeFocused();
    await bell.click();
    await panel.getByRole("tab", { name: "All", exact: true }).click();
    await row.getByRole("button", { name: "Open: Workflow published", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/workflows/${id}$`));
  } finally {
    await page.request.post(`/api/workflows/${id}/archive`, { headers });
  }
});

test("notification center groups generic updates and supports empty, retry and keyboard states", async ({ page }) => {
  const today = new Date().toISOString();
  const earlier = new Date(Date.now() - 3 * 86_400_000).toISOString();
  const items: NotificationDto[] = [
    { id: "generic-new", type: "report.ready", module: "future-module", category: "system", title: "Your report is ready", body: "A report from a newly registered module is ready to view.", href: null, spaceId: null, spaceName: null, createdAt: today, readAt: null, archivedAt: null, version: 1 },
    { id: "generic-old", type: "security.update", module: "future-module", category: "security", title: "Security preferences updated", body: "Your account preferences were updated.", href: null, spaceId: null, spaceName: "Operations", createdAt: earlier, readAt: earlier, archivedAt: null, version: 1 },
  ];
  items.push({ id: "generic-review", type: "policy.review", module: "future-module", category: "action_required", title: "Approval rules need review", body: "Review the updated approval rules before publication.", href: "/projects", spaceId: null, spaceName: null, createdAt: today, readAt: null, archivedAt: null, version: 1 });
  await page.route("**/api/notifications/summary", route => route.fulfill({ json: { unread: 2, capped: false, snapshot: "ui-preview", updatedAt: today } }));
  let fail = false;
  await page.route("**/api/notifications?*", route => {
    if (fail) return route.fulfill({ status: 500, json: { error: { code: "internal", message: "Try again" } } });
    const state = new URL(route.request().url()).searchParams.get("state");
    const filtered = state === "archived" ? [] : state === "unread" ? items.filter(item => !item.readAt) : items;
    return route.fulfill({ json: { items: filtered, total: filtered.length, page: 1, pageSize: 20 } });
  });
  await page.goto("/projects");
  await page.locator('[data-slot="notification-bell"]').click();
  const panel = page.getByRole("dialog", { name: "Notifications", exact: true });
  await expect(panel.getByRole("heading", { name: "Today" })).toBeVisible();
  await expect(panel.getByRole("heading", { name: "Earlier" })).toBeVisible();
  await expect(panel.getByText("Your report is ready", { exact: true })).toBeVisible();
  await expect(panel.getByText("Security preferences updated", { exact: true })).toBeVisible();
  await expect(panel.getByRole("switch", { name: "Animate unread bell" })).toBeHidden();
  await panel.screenshot({ path: test.info().outputPath("notification-grouped.png") });
  await panel.getByRole("tab", { name: "All", exact: true }).focus();
  await page.keyboard.press("End");
  await expect(panel.getByRole("tab", { name: "Archived" })).toBeFocused();
  await expect(panel.getByText("No archived notifications", { exact: true })).toBeVisible();
  await settleAnimations(page);
  expect((await new AxeBuilder({ page }).include('[data-slot="popover-content"]').analyze()).violations).toEqual([]);
  await page.keyboard.press("Home");
  await expect(panel.getByRole("tab", { name: "All", exact: true })).toHaveAttribute("aria-selected", "true");
  fail = true;
  await panel.getByRole("tab", { name: "Unread" }).click();
  await expect(panel.getByText("Couldn't load notifications", { exact: true })).toBeVisible({ timeout: 15_000 });
  fail = false;
  await panel.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(panel.getByText("Your report is ready", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const width = page.viewportSize()!.width;
  await page.setViewportSize({ width, height: 399 });
  await panel.getByRole("button", { name: "Notification settings", exact: true }).click();
  await expect(panel.getByRole("switch", { name: "Animate unread bell" })).toBeVisible();
  const bounds = await panel.boundingBox();
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(399);
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-slot="notification-bell"]')).toBeFocused();
});
