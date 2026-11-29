import { expect, test } from "@playwright/test";
import { AUTH_STATE } from "./global-setup";
import { collectErrors } from "./helpers";

test.use({ storageState: AUTH_STATE });

// Dwell on both routes: the deferred crossfade keeps the departing detail alive on Back.
// Without this pause the CSS-only route change can conceal errors in the retained tree.
for (const [route, label, term, record] of [
  ["/users", "Search users", "citra", "Citra"],
  ["/projects", "Search projects", "Apollo", "Apollo"],
  ["/roles", "Search roles", "Admin", "Admin"],
] as const) for (const source of ["typed", "URL"] as const) {
  test(`${route}: ${source} search survives dwell, Back and Forward`, async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto(source === "URL" ? `${route}?q=${term}` : route);
    const input = page.getByRole("textbox", { name: label, exact: true });
    if (source === "typed") await input.fill(term);
    await expect(input).toHaveValue(term);
    await expect.poll(() => new URL(page.url()).searchParams.get("q")).toBe(term);
    const table = page.getByRole("table");
    const link = table.getByRole("link", { name: new RegExp(record) }).first();
    await expect(link).toBeVisible();
    await page.waitForTimeout(1000);
    const rows = await table.locator("tbody tr").allTextContents();
    const listUrl = page.url();
    const detail = await link.getAttribute("href");
    await link.scrollIntoViewIfNeeded();
    const scroll = await page.evaluate(() => window.scrollY);
    await link.click();
    await expect(page).toHaveURL(new RegExp(`${detail}$`));
    await expect(page.locator("#content h1").filter({ visible: true })).toBeFocused();
    await page.waitForTimeout(1000);
    await page.goBack();
    await expect(page).toHaveURL(listUrl);
    await expect(input).toHaveValue(term);
    await page.waitForTimeout(1000);
    await expect(page.locator("[data-shell-header]")).toBeVisible();
    await expect(table.locator("tbody tr")).toHaveText(rows);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(scroll);
    await page.goForward();
    await expect(page).toHaveURL(new RegExp(`${detail}$`));
    await page.waitForTimeout(1000);
    await expect(page.locator("[data-shell-header]")).toBeVisible();
    await expect(page.locator("#content h1").filter({ visible: true })).toBeVisible();
    expect(errors).toEqual([]);
  });
}

test("a searched second page restores its rows and nonzero scroll position", async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto("/users?q=a&page=2&pageSize=25");
  const input = page.getByRole("textbox", { name: "Search users", exact: true });
  await expect(input).toHaveValue("a");
  const table = page.getByRole("table", { name: "Users", exact: true });
  const link = table.getByRole("link").last();
  await expect(link).toBeVisible();
  await page.waitForTimeout(1000);
  const rows = await table.locator("tbody tr").allTextContents();
  const listUrl = page.url();
  const detail = await link.getAttribute("href");
  await link.scrollIntoViewIfNeeded();
  const scroll = await page.evaluate(() => window.scrollY);
  expect(scroll).toBeGreaterThan(0);
  await link.click();
  await expect(page).toHaveURL(new RegExp(`${detail}$`));
  await page.waitForTimeout(1000);
  await page.goBack();
  await expect(page).toHaveURL(listUrl);
  await expect(input).toHaveValue("a");
  await page.waitForTimeout(1000);
  await expect(page.locator("[data-shell-header]")).toBeVisible();
  await expect(table.locator("tbody tr")).toHaveText(rows);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(scroll);
  await page.goForward();
  await expect(page).toHaveURL(new RegExp(`${detail}$`));
  await page.waitForTimeout(1000);
  await expect(page.locator("[data-shell-header]")).toBeVisible();
  expect(errors).toEqual([]);
});
