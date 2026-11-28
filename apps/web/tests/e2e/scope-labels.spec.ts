import { expect, test } from "@playwright/test";
import { AUTH_STATE } from "./global-setup";
import { csrfOf, expectNoHorizontalScroll, settleAnimations, signIn } from "./helpers";

test.use({ storageState: AUTH_STATE, reducedMotion: "reduce" });
const scope = '[data-slot="page-header"] [data-slot="page-scope"]';

test("organisation destinations keep their scope with zero or one accessible space", async ({ page, browser }) => {
  await page.goto("/users");
  const headers = { "x-csrf-token": await csrfOf(page) };
  const viewer = (await (await page.request.get("/api/users?q=viewer@example.com")).json()).items[0];
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, baseURL: test.info().project.use.baseURL, viewport: test.info().project.use.viewport });
  const limited = await context.newPage();
  try {
    await signIn(limited, "viewer@example.com");
    await limited.waitForURL("/");
    expect((await (await limited.request.get("/api/spaces")).json()).total).toBe(0);
    await limited.goto("/users");
    await expect(limited.locator(scope)).toHaveText("Organisation-wide");
    await limited.goto("/spaces");
    await expect(limited.locator("h1")).toBeVisible();
    await expect(limited.locator(scope)).toHaveCount(0);
    const created = await page.request.post("/api/spaces", { headers, data: { code: `single-${test.info().project.name}`, name: "Only space" } });
    expect(created.status()).toBe(201);
    const space = await created.json();
    try {
      expect((await limited.goto(`/spaces/${space.id}/members`))!.status()).toBe(404);
      await expect(limited.getByRole("heading", { level: 1, name: "Page not found", exact: true })).toBeVisible();
      await expect(limited.locator(scope)).toHaveCount(0);
      await expect(limited.getByText("Only space", { exact: true })).toHaveCount(0);
      expect((await page.request.put(`/api/spaces/${space.id}/members/${viewer.id}`, { headers, data: { roles: ["viewer"] } })).ok()).toBe(true);
      await limited.goto(`/spaces/${space.id}/members`);
      await expect(limited.locator(scope)).toHaveText("Space: Only space");
      expect((await (await limited.request.get("/api/spaces")).json()).total).toBe(1);
      if (test.info().project.name === "mobile") await limited.getByRole("button", { name: "Open navigation" }).click();
      await expect(limited.getByRole("group", { name: "Space: Only space", exact: true })).toBeVisible();
      await expect(limited.getByRole("button", { name: /switch space/ })).toHaveCount(0);
      await limited.goto("/users");
      await expect(limited.locator(scope)).toHaveText("Organisation-wide");
    } finally {
      expect((await page.request.delete(`/api/spaces/${space.id}/members/${viewer.id}`, { headers })).ok()).toBe(true);
    }
  } finally { await context.close(); }
  for (const path of ["/", "/users", "/roles", "/permissions", "/projects", "/users/new"]) {
    await page.goto(path);
    await expect(page.locator(scope)).toHaveText("Organisation-wide");
    await expectNoHorizontalScroll(page);
  }
  for (const path of ["/me", "/ds", "/approvals", "/unknown-destination"]) {
    await page.goto(path);
    await expect(page.locator("h1")).toBeVisible();
    await expect(page.locator(scope)).toHaveCount(0);
  }
});

test("space labels follow client-side switching and retain the full long name", async ({ page, isMobile }) => {
  await page.goto("/");
  const headers = { "x-csrf-token": await csrfOf(page) };
  const name = "A space with a deliberately long name for operations and collaboration across departments and teams";
  const create = async (code: string, name: string) => {
    const r = await page.request.post("/api/spaces", { headers, data: { code: `${code}-${test.info().project.name}`, name } });
    expect(r.status()).toBe(201);
    return r.json() as Promise<{ id: string }>;
  };
  const first = await create("scope-first", "First space");
  const second = await create("scope-second", name);
  await page.goto(`/spaces/${first.id}/members`);
  await expect(page.locator(scope)).toHaveText("Space: First space");
  const height = (await page.locator('[data-slot="page-header"]').boundingBox())!.height;
  await page.evaluate(() => { document.documentElement.dataset.clientNavigation = "kept"; });
  if (isMobile) await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("button", { name: "First space, switch space", exact: true }).click();
  await page.getByRole("menuitemradio").filter({ hasText: `scope-second-${test.info().project.name}` }).click();
  await expect(page).toHaveURL(new RegExp(`/spaces/${second.id}/members$`));
  await expect(page.locator(scope)).toHaveCount(1); // the outgoing page's frozen transition copy has gone
  await expect(page.locator(scope)).toHaveText(`Space: ${name}`);
  await expect(page.locator("html")).toHaveAttribute("data-client-navigation", "kept");
  if (isMobile) await expect(page.locator('[data-slot="drawer-content"]')).toHaveCount(0);
  await expect.poll(() => page.locator(scope).ariaSnapshot()).toContain(name);
  await expect(page.locator(scope)).toBeVisible();
  await settleAnimations(page);
  expect((await page.locator('[data-slot="page-header"]').boundingBox())!.height).toBeLessThanOrEqual(height);
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
  await expectNoHorizontalScroll(page);
  if (isMobile) {
    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Space settings", exact: true }).click();
  } else await page.getByRole("button", { name: "Space settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Space settings", exact: true });
  await settings.getByRole("textbox", { name: "Name", exact: true }).fill("Renamed space");
  await settings.getByRole("button", { name: "Rename space", exact: true }).click();
  await expect(settings).toHaveCount(0);
  await expect(page.locator(scope)).toHaveText("Space: Renamed space");
  await expect(page.locator("html")).toHaveAttribute("data-client-navigation", "kept");
});

test("header height stays within the measured base at 1440, 1024 and 390 px", async ({ page, isMobile }, info) => {
  const widths = isMobile ? [390] : info.project.name === "desktop" ? [1440, 1024] : [1024];
  for (const width of widths) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    for (const path of ["/", "/users", "/roles", "/permissions", "/projects", "/users/new", "/projects/new"]) {
      await page.goto(path);
      await expect(page.locator(scope)).toHaveText("Organisation-wide");
      const baseHeight = width === 390 && ["/users", "/permissions", "/projects"].includes(path) ? 94 : 50;
      expect((await page.locator('[data-slot="page-header"]').boundingBox())!.height, `${path} at ${width}`).toBeLessThanOrEqual(baseHeight);
      expect((await page.locator('[data-shell-header]').boundingBox())!.height).toBeLessThanOrEqual(width === 390 ? path === "/" ? 112 : 57 : 56);
      await expectNoHorizontalScroll(page);
    }
    await page.goto("/users/00000000-0000-4000-8000-000000000000");
    await expect(page.getByRole("heading", { level: 1, name: "User", exact: true })).toBeVisible();
    await expect(page.locator(scope)).toHaveText("Organisation-wide");
    expect((await page.locator('[data-slot="page-header"]').boundingBox())!.height).toBe(28);
  }
});

test("palette trigger matches its visible label and drawer handoff keeps focus", async ({ page, isMobile }) => {
  await page.goto("/users");
  const trigger = page.locator("[data-shell-header]").getByRole("button", { name: "Go to a page or task", exact: true });
  await expect(trigger).toHaveAccessibleName("Go to a page or task");
  await expect(trigger).toHaveAttribute("aria-keyshortcuts", "Meta+K Control+K");
  if (test.info().project.name === "desktop") await expect(trigger.getByText("Go to a page or task", { exact: true })).toBeVisible();
  for (const key of ["Control+k", "Meta+k"]) {
    await trigger.focus();
    await page.keyboard.press(key);
    await expect(page.getByRole("dialog", { name: "Search pages", exact: true }).getByRole("combobox")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
  }
  if (!isMobile) return;
  const nav = page.getByRole("button", { name: "Open navigation" });
  await nav.click();
  const drawer = page.getByRole("dialog", { name: "Navigation", exact: true });
  const entry = drawer.getByRole("button", { name: "Go to a page or task", exact: true });
  await expect(entry.getByText("Go to a page or task", { exact: true })).toBeVisible();
  await expect(entry).toHaveAccessibleName("Go to a page or task");
  await expect(entry).toHaveAttribute("aria-keyshortcuts", "Meta+K Control+K");
  await expect(entry).toContainText("K");
  await entry.focus(); await page.keyboard.press("Enter");
  await expect(drawer).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Search pages", exact: true }).getByRole("combobox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(nav).toBeFocused();
  await nav.click();
  await entry.click();
  await expect(page.getByRole("dialog", { name: "Search pages", exact: true }).getByRole("combobox")).toBeFocused();
  await page.getByRole("dialog", { name: "Search pages", exact: true }).getByRole("combobox").fill("Roles");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Roles", exact: true })).toBeFocused();
});
