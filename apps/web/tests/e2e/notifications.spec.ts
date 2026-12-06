import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { AUTH_STATE } from "./global-setup";
import { csrfOf } from "./helpers";

test.use({ storageState: AUTH_STATE });
for (const reduced of [false, true]) test(`global notification bell delivers workflow updates${reduced ? " with reduced motion" : " with continuous motion"}`, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference" });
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
    if (!reduced) {
      await panel.getByRole("switch", { name: "Animate unread bell" }).click();
      await expect.poll(() => ringing.evaluate(el => getComputedStyle(el).animationName)).toBe("none");
      await panel.getByRole("switch", { name: "Animate unread bell" }).click();
      await expect.poll(() => ringing.evaluate(el => getComputedStyle(el).animationName)).toBe("notification-ring");
    }
    expect((await new AxeBuilder({ page }).include('[data-slot="popover-content"]').analyze()).violations).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await panel.screenshot({ path: test.info().outputPath("notification-inbox.png") });
    const row = panel.getByRole("listitem").filter({ hasText: name });
    await row.getByRole("button", { name: "Mark read", exact: true }).click();
    await expect(row).toHaveCount(0);
    await expect(bell.locator('[data-slot="notification-count"]')).toHaveCount(0);
    await expect.poll(() => ringing.evaluate(el => getComputedStyle(el).animationName)).toBe("none");
    await panel.getByRole("radio", { name: "All", exact: true }).click();
    await expect(row).toBeVisible();
    await row.getByRole("button", { name: "Mark unread", exact: true }).click();
    await expect(bell.locator('[data-slot="notification-count"]')).toBeVisible();
    await row.getByRole("button", { name: "Archive", exact: true }).click();
    await expect(row).toHaveCount(0);
    await panel.getByRole("radio", { name: "Archived", exact: true }).click();
    await row.getByRole("button", { name: "Restore", exact: true }).click();
    await panel.getByRole("radio", { name: "Unread" }).click();
    await expect(row).toBeVisible();
    await panel.getByRole("button", { name: "Mark all read", exact: true }).click();
    await expect(bell.locator('[data-slot="notification-count"]')).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(bell).toBeFocused();
  } finally {
    await page.request.post(`/api/workflows/${id}/archive`, { headers });
  }
});
