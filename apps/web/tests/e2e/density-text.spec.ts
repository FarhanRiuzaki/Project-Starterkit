import { expect, test } from "@playwright/test";
import type { ActivityDto, AuthLogDto } from "@starterkit/shared/contracts/audit";
import { AUTH_STATE } from "./global-setup";
import { expectNoHorizontalScroll, smallTouchTargets } from "./helpers";

test.use({ storageState: AUTH_STATE, reducedMotion: "reduce" });

test("New user hints stay 12/16 without adding a line or changing field heights", async ({ page, isMobile }) => {
  await page.goto("/users/new");
  const username = page.getByRole("textbox", { name: "Username", exact: true });
  await expect(username).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const fields = page.locator('[data-slot="field"]');
  expect(await fields.evaluateAll(nodes => nodes.map(e => e.getBoundingClientRect().height))).toEqual(isMobile ? [68, 92, 68, 68] : [56, 80, 56, 56]);
  const note = page.locator("#u-username-note");
  await expect(note).toHaveCSS("font-size", "12px");
  await expect(note).toHaveCSS("line-height", "16px");
  expect((await note.boundingBox())!.height).toBe(16);
  await expect(username).toHaveAccessibleDescription("3–32 letters, numbers, dots, dashes or underscores.");
  for (const field of await fields.all()) {
    const control = field.locator("input");
    await expect(control).toHaveAccessibleName((await field.locator("label").innerText()).replace("*", ""));
  }
  await page.getByRole("button", { name: "Create user", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Name", exact: true })).toBeFocused();
  await expectNoHorizontalScroll(page);
});

test("density changes immediately, persists, and keeps toolbar and bulk geometry", async ({ page, isMobile }) => {
  await page.goto("/users");
  let loads = 0;
  page.on("load", () => loads++);
  for (const density of ["Compact", "Comfortable"]) {
    if (isMobile) await page.getByRole("button", { name: "Open navigation", exact: true }).click();
    await page.getByRole("button", { name: /, account menu$/ }).filter({ visible: true }).click();
    await page.getByRole("menuitemradio", { name: density, exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-density", density.toLowerCase());
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
    if (isMobile) await page.getByRole("button", { name: "Close navigation", exact: true }).click();
    expect(loads).toBe(0);
    const table = page.getByRole("table", { name: "Users", exact: true });
    const first = table.locator("tbody tr").first();
    const before = await first.boundingBox();
    const toolbar = await page.locator('[data-slot="toolbar"]').last().boundingBox();
    const checkbox = table.getByRole("checkbox", { name: "Select Admin User", exact: true });
    if (isMobile) await checkbox.locator("..").tap(); else await checkbox.check();
    expect(await first.boundingBox()).toEqual(before);
    expect(await page.locator('[data-slot="toolbar"]').last().boundingBox()).toEqual(toolbar);
    await page.getByRole("button", { name: "Clear selection", exact: true }).click();
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
    expect(await first.boundingBox()).toEqual(before);
    if (isMobile) expect(await smallTouchTargets(page)).toEqual([]);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-density", density.toLowerCase());
    loads = 0;
  }
});

test("character counters keep the 12/16 role in normal, warning and error states", async ({ page }) => {
  await page.goto("/ds/forms");
  const bio = page.getByRole("textbox", { name: "Bio", exact: true });
  await expect(bio).toBeVisible();
  for (const length of [0, 145, 165]) {
    await bio.fill("a".repeat(length));
    const counter = bio.locator("..").locator("span[id]");
    await expect(counter).toHaveCSS("font-size", "12px");
    await expect(counter).toHaveCSS("line-height", "16px");
    await expect(counter).toContainText(length > 160 ? "5 characters too many" : `${length} of 160 characters`);
    if (length >= 145) await expect(bio).toHaveAccessibleDescription(length > 160 ? "5 characters too many" : "15 characters left");
    await expect(bio).toBeFocused();
  }
});

for (const log of ["auth", "activity"]) {
  test(`${log} audit timestamps add no line against the base for controlled rows at 768 and 1024 px`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, storageState: AUTH_STATE, viewport: { width: 1024, height: 900 }, reducedMotion: "reduce" });
    const page = await context.newPage();
    try {
      const at = "2026-11-29T03:41:00.000Z", userId = "00000000-0000-4000-8000-000000000001";
      const authRows: AuthLogDto[] = [
        { id: "density-logout", at, userId, login: "apple@example.com", event: "logout", method: "apple", ip: "unknown", device: "Chrome on macOS", location: null },
        // This wide event label from auth.spec narrows Time for every row, even on the pre-floor build.
        { id: "density-2fa", at, userId, login: "twofa@example.com", event: "password_ok", method: "password", ip: "unknown", device: "Chrome on macOS", location: null },
      ];
      const activityRows: ActivityDto[] = [
        { id: "density-create", at, actor: { id: userId, name: "Admin User" }, action: "project.create", target: { type: "project", id: userId, label: "Reference project" }, before: null, after: null },
        { id: "density-update", at, actor: { id: userId, name: "Admin User" }, action: "user.update", target: { type: "user", id: userId, label: "A deliberately long recorded target label" }, before: null, after: null },
      ];
      const items = log === "auth" ? authRows : activityRows;
      await page.clock.setFixedTime(new Date(at));
      await page.route(url => url.pathname === `/api/audit/${log}`, route => route.fulfill({ json: { items, total: items.length, page: 1, pageSize: 15 } }));
      await page.goto(`/audit/${log}`);
      await page.locator("html").evaluate(e => { e.dataset.density = "comfortable"; });
      // SSR can contain records written by other specs. Refresh through the controlled client response first.
      await page.getByRole("button", { name: "Refresh now", exact: true }).filter({ visible: true }).click();
      const rows = page.locator("table tbody tr[data-key]");
      await expect(rows).toHaveCount(items.length);
      for (const [i, item] of items.entries()) await expect(rows.nth(i)).toHaveAttribute("data-key", item.id);
      const captions = rows.locator("td:first-child .text-caption");
      await expect(captions).toHaveCount(items.length);
      const heights = () => captions.evaluateAll(nodes => nodes.map(e => e.getBoundingClientRect().height));
      for (const width of [768, 1024]) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate(() => document.fonts.ready);
        for (const caption of await captions.all()) {
          await expect(caption).toHaveCSS("font-size", "12px");
          await expect(caption).toHaveCSS("line-height", "16px");
        }
        const current = await heights();
        // Only timestamp wrapping is the contract: another cell may legitimately make the whole row taller.
        const reference = await page.addStyleTag({ content: ".text-caption { font-size: 11px !important; } td:first-child .text-caption { font-family: var(--font-mono) !important; }" });
        await page.evaluate(() => document.fonts.ready);
        const before = await heights();
        await reference.evaluate(e => e.parentNode?.removeChild(e));
        for (const [i, height] of current.entries()) expect(height, `${log} ${items[i]!.id} timestamp at ${width}px`).toBeLessThanOrEqual(before[i]!);
        expect(await heights()).toEqual(current);
      }
    } finally { await context.close(); }
  });
}

test("coarse 768 px Users and Projects keep Comfortable rows when absolute dates are visible", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: AUTH_STATE, viewport: { width: 768, height: 900 }, hasTouch: true, reducedMotion: "reduce" });
  const page = await context.newPage();
  try {
    for (const route of ["users", "projects"]) {
      await page.goto(`/${route}`);
      const rows = page.locator("table tbody tr");
      await expect(rows).toHaveCount(15);
      await page.evaluate(() => document.fonts.ready);
      expect(await rows.evaluateAll(nodes => nodes.map(e => e.getBoundingClientRect().height))).toEqual(Array(15).fill(52));
      await expectNoHorizontalScroll(page);
    }
  } finally { await context.close(); }
});

test("showcase helper copy stays readable and spring values retain their phone line counts", async ({ page, isMobile }) => {
  test.skip(!isMobile, "the narrow reference where larger captions can wrap");
  await page.goto("/ds/forms");
  for (const text of ["Uploads are unavailable during an import.", "Example. Nothing is sent until you confirm."]) {
    const note = page.getByText(text, { exact: true });
    await expect(note).toBeVisible();
    expect((await note.boundingBox())!.height).toBe(16);
  }
  // Keep the full pricing behavior; wrapping this note is preferable to losing when taxes are calculated.
  const terms = page.getByText("Example price · billed monthly · taxes calculated at checkout", { exact: true });
  await expect(terms).toBeVisible();
  await expect(terms).toHaveCSS("font-size", "12px");
  expect((await terms.boundingBox())!.height).toBe(32);
  await page.goto("/ds/motion");
  await expect(page.locator('[data-token="SPRING_FLIP"]')).toBeVisible();
  expect((await page.locator('[data-token="SPRING_FLIP"]').boundingBox())!.height).toBeLessThanOrEqual(31);
  expect((await page.getByText(/^Applies to the inline demos\./).boundingBox())!.height).toBeLessThanOrEqual(64);
});

test("row tokens match rendered heights on fine and coarse pointers; wrapped content grows", async ({ browser, baseURL }, info) => {
  // Cover desktop, touch tablet and touch phone, including a wide table on a coarse pointer.
  const context = await browser.newContext({ baseURL, storageState: AUTH_STATE, viewport: { width: 1440, height: 900 }, hasTouch: info.project.name !== "desktop", reducedMotion: "reduce" });
  const page = await context.newPage();
  try {
    const coarse = info.project.name !== "desktop";
    for (const route of ["users", "permissions"]) {
      await page.goto(`/${route}`);
      for (const density of ["comfortable", "compact"]) {
        await page.locator("html").evaluate((e, value) => { e.dataset.density = value; }, density);
        const table = page.getByRole("table", { name: route === "users" ? "Users" : "Permissions", exact: true });
        const token = route === "users" ? "--row-h-identity" : "--row-h";
        const height = density === "comfortable" ? (route === "users" ? 52 : 44) : (route === "users" || coarse ? 44 : 36);
        expect(await table.evaluate((e, key) => getComputedStyle(e).getPropertyValue(key).trim(), token)).toBe(`${height}px`);
        const rows = table.locator("tbody tr");
        expect(await rows.evaluateAll(nodes => nodes.map(e => e.getBoundingClientRect().height))).toEqual(Array(15).fill(height));
        expect((await table.locator("thead").boundingBox())!.y).toBe(coarse ? 240 : 228);
        await expect(table).toHaveCSS("font-size", "14px");
        await expect(table).toHaveCSS("line-height", "20px");
        if (coarse) expect(await smallTouchTargets(page)).toEqual([]);
      }
      const row = page.getByRole("table", { name: route === "users" ? "Users" : "Permissions", exact: true }).locator("tbody tr").first();
      const cell = row.locator("td").nth(route === "users" ? 1 : 0);
      await cell.evaluate(e => { e.textContent = "Wrapped content must remain readable without clipping. ".repeat(16); });
      expect((await row.boundingBox())!.height).toBeGreaterThan(52);
      expect(await cell.evaluate(e => e.scrollHeight <= e.clientHeight)).toBe(true);
      await expectNoHorizontalScroll(page);
    }
  } finally { await context.close(); }
});
