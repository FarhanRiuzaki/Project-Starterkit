import { expect, test } from "@playwright/test";
import { AUTH_STATE } from "./global-setup";
import { collectErrors } from "./helpers";

test.use({ storageState: AUTH_STATE });

test("rapid Back then Forward republishes the retained detail breadcrumb", async ({ page, isMobile }, info) => {
  const errors = collectErrors(page);
  await page.goto("/users?q=citra");
  const link = page.getByRole("table", { name: "Users", exact: true }).getByRole("link", { name: "Citra Lestari", exact: true });
  await expect(link).toBeVisible();
  await page.waitForTimeout(1000);
  await link.click();
  const heading = page.getByRole("heading", { name: "Citra Lestari", exact: true });
  await expect(heading).toBeVisible();
  const current = page.getByRole("navigation", { name: "Breadcrumb" }).locator('[aria-current="page"]');
  await expect(current).toHaveText("Citra Lestari");
  await page.waitForTimeout(1000);
  const elapsed: number[] = [];
  for (let i = 0; i < 3; i++) {
    const start = Date.now();
    await page.goBack({ waitUntil: "commit" });
    await page.goForward({ waitUntil: "commit" });
    elapsed.push(Date.now() - start);
    await expect(heading).toBeVisible();
    // Let the exiting list finish: its cleanup must not erase the re-entered detail's publication.
    await page.waitForTimeout(1000);
    await expect(current).toHaveText("Citra Lestari");
    if (!isMobile) await expect(current).toBeVisible(); // phone intentionally shows only the parent crumb
    await expect(page.locator("[data-shell-header]")).toBeVisible();
  }
  await info.attach("round-trip-ms", { body: JSON.stringify(elapsed), contentType: "application/json" });
  expect(Math.max(...elapsed)).toBeLessThan(100);
  expect(errors).toEqual([]);
});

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
    // Compare record identity and order, not relative timestamps that can change while away.
    const rowKeys = () => table.locator("tbody tr").evaluateAll(rows => rows.map(row => row.getAttribute("data-key")));
    const rows = await rowKeys();
    expect(rows).not.toContain(null);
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
    await expect.poll(rowKeys).toEqual(rows);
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
  const rowKeys = () => table.locator("tbody tr").evaluateAll(rows => rows.map(row => row.getAttribute("data-key")));
  const rows = await rowKeys();
  expect(rows).not.toContain(null);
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
  await expect.poll(rowKeys).toEqual(rows);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(scroll);
  await page.goForward();
  await expect(page).toHaveURL(new RegExp(`${detail}$`));
  await page.waitForTimeout(1000);
  await expect(page.locator("[data-shell-header]")).toBeVisible();
  expect(errors).toEqual([]);
});
