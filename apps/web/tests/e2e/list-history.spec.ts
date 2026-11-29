import { expect, test } from "@playwright/test";
import { AUTH_STATE } from "./global-setup";
import { collectErrors } from "./helpers";

test.use({ storageState: AUTH_STATE });

test("refresh keeps the rows matched to the visible Users search", async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto("/users?q=citra");
  const search = page.getByRole("textbox", { name: "Search users", exact: true });
  await expect(search).toHaveValue("citra");
  const rows = page.getByRole("table", { name: "Users", exact: true }).locator("tbody tr");
  await expect(rows).toHaveCount(5);
  for (const row of await rows.all()) await expect(row).toContainText(/citra/i);
  const keys = await rows.evaluateAll(items => items.map(row => row.getAttribute("data-key")));
  const response = page.waitForResponse(r => {
    const url = new URL(r.url());
    return url.pathname === "/api/users" && url.searchParams.get("q") === "citra" && r.ok();
  });
  await page.getByRole("button", { name: "Refresh now", exact: true }).filter({ visible: true }).click();
  await response;
  await expect(search).toHaveValue("citra");
  await expect(page).toHaveURL(/\/users\?q=citra$/);
  await expect(rows).toHaveCount(5);
  await expect.poll(() => rows.evaluateAll(items => items.map(row => row.getAttribute("data-key")))).toEqual(keys);
  for (const row of await rows.all()) await expect(row).toContainText(/citra/i);
  expect(errors).toEqual([]);
});

test("rapid Back then Forward republishes the retained detail breadcrumb", async ({ page, isMobile }) => {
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
  for (let i = 0; i < 3; i++) {
    // Issue Forward in the mutation that marks the retained detail inert, before its exit can finish.
    // A runner's wall-clock speed must not decide whether this exercises re-entry.
    await heading.evaluate(element => new Promise<void>((resolve, reject) => {
      const retained = element.closest("[data-page-swap]")?.firstElementChild;
      if (!(retained instanceof HTMLElement)) { reject(new Error("The detail must use the deferred page transition")); return; }
      const observer = new MutationObserver(() => {
        if (!retained.inert) return;
        observer.disconnect();
        history.forward();
        resolve();
      });
      observer.observe(retained, { attributes: true, attributeFilter: ["inert"] });
      history.back();
    }));
    await expect(heading).toBeVisible();
    // Let the exiting list finish: its cleanup must not erase the re-entered detail's publication.
    await page.waitForTimeout(1000);
    await expect(current).toHaveText("Citra Lestari");
    if (!isMobile) await expect(current).toBeVisible(); // phone intentionally shows only the parent crumb
    await expect(page.locator("[data-shell-header]")).toBeVisible();
  }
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
