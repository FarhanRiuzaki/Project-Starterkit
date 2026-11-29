import { expect, type Page, test } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { AUTH_STATE } from "./global-setup";
import { expectNoHorizontalScroll } from "./helpers";

test.use({ storageState: AUTH_STATE, colorScheme: "light", reducedMotion: "reduce" });
const tableOf = (page: Page) => page.getByRole("table", { name: "Users", exact: true });
const bulkOf = (page: Page) => page.getByRole("region", { name: "Bulk actions", exact: true });
async function capture(page: Page, name: string) {
  if (!process.env.W1_EVIDENCE_DIR) return;
  mkdirSync(process.env.W1_EVIDENCE_DIR, { recursive: true });
  await page.screenshot({ path: path.join(process.env.W1_EVIDENCE_DIR, `${name}.png`) });
}

for (const density of ["comfortable", "compact"]) test(`bulk toolbar replaces normal controls without moving thead; both scopes are explicit and cancel writes nothing (${density})`, async ({ page }) => {
  await page.goto("/users");
  await page.locator("html").evaluate((e, value) => { e.dataset.density = value; }, density);
  const table = tableOf(page);
  const admin = table.getByRole("checkbox", { name: "Select Admin User", exact: true });
  await expect(admin).toBeVisible();
  const top = () => table.locator("thead").evaluate(e => e.getBoundingClientRect().top);
  const before = await top();
  expect(before, "resting header must not be lower than the original list").toBeLessThanOrEqual(228);
  await capture(page, "after-normal-desktop-light");
  await admin.check();
  const selected = await top();
  expect(selected).toBe(before);
  await expect(bulkOf(page)).toContainText("1 selected · on this page");
  await expect(bulkOf(page).getByRole("checkbox")).toHaveAccessibleName("1 selected · on this page");
  await expect(page.getByRole("checkbox", { name: "Select all 15 on this page", exact: true })).toHaveCount(1);
  await capture(page, "after-selected-desktop-light");
  let writes = 0;
  page.on("request", request => { if (request.method() !== "GET" && request.url().includes("/api/users")) writes++; });
  await bulkOf(page).getByRole("button", { name: "Deactivate", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Scope: selected users on this page only.");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await table.getByRole("checkbox", { name: "Select all 15 on this page", exact: true }).check();
  await bulkOf(page).getByRole("button", { name: /^Select all \d+ users$/ }).click();
  const all = await top();
  expect(all).toBe(before);
  await expect(bulkOf(page)).toContainText("matching current filters");
  await bulkOf(page).getByRole("button", { name: "Deactivate", exact: true }).click();
  await expect(dialog).toContainText("Scope: all users matching the current filters.");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(writes).toBe(0);
  await bulkOf(page).getByRole("button", { name: "Clear selection", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(table.getByRole("checkbox", { name: "Select all 15 on this page", exact: true })).toBeFocused();
  if (process.env.W1_EVIDENCE_DIR) writeFileSync(path.join(process.env.W1_EVIDENCE_DIR, "after-geometry.json"), JSON.stringify({ before, selected, all, shift: selected - before }, null, 2));
});

test("1024 px header stays within the baseline footprint through page and all-matches selection", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto("/users");
  const table = tableOf(page);
  const top = () => table.locator("thead").evaluate(e => e.getBoundingClientRect().top);
  const before = await top();
  expect(before).toBeLessThanOrEqual(228);
  await capture(page, "after-normal-1024-light");
  await table.getByRole("checkbox", { name: "Select all 15 on this page", exact: true }).check();
  const selected = await top();
  expect(selected).toBe(before);
  await bulkOf(page).getByRole("button", { name: /^Select all \d+ users$/ }).click();
  const all = await top();
  expect(all).toBe(before);
  await capture(page, "after-selected-1024-light");
  const label = bulkOf(page).locator("label span");
  await label.evaluate(el => { el.textContent = "All selected users matching the current filters, including a deliberately long scope description that must not move the table"; });
  expect(await top()).toBe(before);
  await expect(bulkOf(page).getByRole("checkbox")).toHaveAccessibleName(/including a deliberately long scope description/);
  await expectNoHorizontalScroll(page);
  if (process.env.W1_EVIDENCE_DIR) writeFileSync(path.join(process.env.W1_EVIDENCE_DIR, "geometry-1024.json"), JSON.stringify({ before, selected, all }, null, 2));
});

for (const kind of ["filter", "sort", "paging"] as const) {
  test(`${kind}: held rows remain legible but selection and actions are disabled until current results settle`, async ({ page }) => {
    await page.goto("/users");
    const table = tableOf(page);
    await table.getByRole("checkbox", { name: "Select all 15 on this page", exact: true }).check();
    await bulkOf(page).getByRole("button", { name: /^Select all \d+ users$/ }).click();
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let requested = false;
    await page.route("**/api/users?**", async route => { requested = true; await held; await route.continue(); });
    try {
      if (kind === "filter") {
        await page.getByRole("button", { name: "Filters", exact: true }).click();
        await page.getByRole("dialog", { name: "Filters", exact: true }).getByRole("checkbox", { name: "Inactive", exact: true }).check();
        await page.keyboard.press("Escape");
      } else if (kind === "sort") await table.getByRole("button", { name: "User", exact: true }).click();
      else await page.getByRole("button", { name: "Next page", exact: true }).click();
      await expect.poll(() => requested).toBe(true);
      await expect(table).toHaveAttribute("aria-busy", "true");
      await expect(table.getByRole("link", { name: "Admin User", exact: true })).toBeVisible();
      for (const checkbox of await table.getByRole("checkbox").all()) await expect(checkbox).toBeDisabled();
      await expect(table.getByRole("button", { name: "Actions for Admin User", exact: true })).toBeDisabled();
      const staleBulk = page.getByRole("region", { name: "Bulk actions", exact: true, includeHidden: true });
      await expect(staleBulk.getByRole("button", { name: "Deactivate", exact: true, includeHidden: true })).toBeDisabled();
      await expect(bulkOf(page)).toBeHidden();
      // Reads outside this table have no busy lock: the user can still inspect their saved views.
      const views = page.waitForResponse(response => new URL(response.url()).pathname === "/api/me/views");
      await page.getByRole("button", { name: "Views", exact: true }).click();
      await expect(page.getByRole("menu")).toBeVisible();
      expect((await views).ok()).toBe(true);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("menu")).toBeHidden();
      if (kind === "filter") {
        await expect(page.locator('[data-slot="filter-active-summary"]:visible')).toContainText("Status: Inactive");
        await capture(page, "after-busy-desktop-light");
      }
      release();
      await expect(table).not.toHaveAttribute("aria-busy", "true");
      for (const checkbox of await table.getByRole("checkbox").all()) { await expect(checkbox).toBeEnabled(); await expect(checkbox).not.toBeChecked(); }
      await expect(bulkOf(page)).toBeHidden();
      if (kind === "filter") {
        await expect(table.getByRole("link", { name: "Admin User", exact: true })).toHaveCount(0);
        await capture(page, "after-settled-desktop-light");
      }
    } finally { release(); }
  });
}

test("retry and cancel a failed transition never revive retained selection or confirmation", async ({ page }) => {
  await page.goto("/users");
  const table = tableOf(page);
  await table.getByRole("checkbox", { name: "Select Admin User", exact: true }).check();
  await bulkOf(page).getByRole("button", { name: "Deactivate", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Deactivate 1 user", exact: true })).toBeVisible();
  let fail = true;
  await page.route("**/api/users?**", route => fail
    ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "internal", message: "Something went wrong. Try again." } }) })
    : route.continue());
  await page.evaluate(() => window.history.pushState(null, "", "/users?page=2"));
  await expect(page.getByRole("dialog", { name: "Deactivate 1 user", exact: true })).toBeHidden();
  const retry = page.getByRole("button", { name: "Try again", exact: true });
  await expect(retry).toBeVisible();
  await expect(bulkOf(page)).toBeHidden();
  fail = false;
  await retry.click();
  await expect(table).toBeVisible();
  await expect(table).not.toHaveAttribute("aria-busy", "true");
  await expect(table.locator('input[type="checkbox"]:checked')).toHaveCount(0);
  await page.goBack();
  await expect(table.getByRole("checkbox", { name: "Select Admin User", exact: true })).not.toBeChecked();
  await expect(bulkOf(page)).toBeHidden();
});

test("an open row menu cannot submit a retained-row action", async ({ page }) => {
  await page.goto("/users");
  await tableOf(page).getByRole("button", { name: "Actions for Admin User", exact: true }).click();
  const action = page.getByRole("menuitem", { name: "Deactivate user", exact: true });
  await expect(action).toBeEnabled();
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/users?**", async route => { await held; await route.continue(); });
  try {
    await page.evaluate(() => window.history.pushState(null, "", "/users?status=inactive"));
    await expect(action).toBeDisabled();
    await expect(page.getByRole("menu")).toContainText("Wait for the current results");
  } finally { release(); }
});

test("canceling a held page change with Back ignores its late response", async ({ page }) => {
  await page.goto("/users");
  const table = tableOf(page);
  const admin = table.getByRole("checkbox", { name: "Select Admin User", exact: true });
  await admin.check();
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/users?**", async route => { await held; await route.continue(); });
  try {
    await page.getByRole("button", { name: "Next page", exact: true }).click();
    await expect(admin).toBeDisabled();
    await page.goBack();
    await expect(admin).toBeEnabled();
    await expect(admin).not.toBeChecked();
    await admin.check();
    const response = page.waitForResponse(r => new URL(r.url()).pathname === "/api/users" && new URL(r.url()).searchParams.get("page") === "2");
    release();
    expect((await response).ok()).toBe(true);
    await expect(page).toHaveURL(/\/users$/);
    await expect(admin).toBeChecked();
    await expect(bulkOf(page)).toContainText("1 selected · on this page");
  } finally { release(); }
});

test.describe("phone bulk mode", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  test("touch selection replaces the toolbar and keeps actions reachable", async ({ page }) => {
    await page.goto("/users");
    const table = tableOf(page);
    const first = table.locator("tbody tr").first();
    const before = await first.evaluate(e => e.getBoundingClientRect().top);
    expect(before, "resting phone list must not pay for hidden bulk controls").toBeLessThanOrEqual(501);
    await expect(page.getByRole("checkbox", { name: "Select page", exact: true })).toHaveAccessibleName("Select page");
    await capture(page, "after-normal-phone-light");
    await table.locator('[data-mobile="lead"] label').nth(1).tap();
    await expect(bulkOf(page)).toContainText("1 selected · on this page");
    await expect(bulkOf(page).getByRole("checkbox")).toHaveAccessibleName("1 selected · on this page");
    const selected = await first.evaluate(e => e.getBoundingClientRect().top);
    expect(selected).toBe(before);
    if (process.env.W1_EVIDENCE_DIR) writeFileSync(path.join(process.env.W1_EVIDENCE_DIR, "phone-geometry.json"), JSON.stringify({ width: 390, before, selected, shift: selected - before }, null, 2));
    await capture(page, "after-selected-phone-light");
    await expectNoHorizontalScroll(page);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(bulkOf(page)).toBeInViewport();
    await bulkOf(page).getByRole("button", { name: "More bulk actions", exact: true }).tap();
    await page.getByRole("menuitem", { name: "Deactivate", exact: true }).tap();
    await expect(page.getByRole("dialog", { name: "Deactivate 1 user", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Cancel", exact: true }).tap();
    for (const [action, title] of [["Assign role", "Assign role to 1 user"], ["Delete", "Delete 1 user"]]) {
      await bulkOf(page).getByRole("button", { name: "More bulk actions", exact: true }).tap();
      await page.getByRole("menuitem", { name: action, exact: true }).tap();
      await expect(page.getByRole("dialog", { name: title, exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Cancel", exact: true }).tap();
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    await bulkOf(page).locator("label").tap();
    await bulkOf(page).getByRole("button", { name: /^Select all \d+ users$/ }).tap();
    expect(await first.evaluate(e => e.getBoundingClientRect().top)).toBe(before);
    await expect(bulkOf(page).getByRole("checkbox")).toHaveAccessibleName(/^All \d+ selected · matching current filters$/);
    await capture(page, "after-all-matches-phone-light");
    await bulkOf(page).getByRole("button", { name: "Clear selection", exact: true }).tap();
    await expect(table.locator('tbody input[type="checkbox"]').first()).toBeFocused();
  });
});
