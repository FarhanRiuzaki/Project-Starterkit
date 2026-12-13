import { expect, test } from "@playwright/test";
import path from "node:path";
import { AUTH_STATE, SCRATCH } from "./global-setup";
import { axeSerious, csrfOf, expectNoHorizontalScroll, signIn } from "./helpers";

test.use({ storageState: AUTH_STATE });
const remembered = "/users?role=Viewer&status=active&status=inactive";
const isRemembered = (url: URL) => url.pathname === "/users" && url.searchParams.get("role") === "Viewer" && url.searchParams.getAll("status").sort().join() === "active,inactive";

test("the desktop sidebar toggle straddles the divider in both states", async ({ page }) => {
  await page.goto("/users");
  const header = page.locator("[data-shell-header]");
  const toggle = header.locator('[data-slot="sidebar-toggle"]');
  for (const expanded of [true, false]) {
    await expect(toggle).toHaveAttribute("aria-expanded", String(expanded));
    await expect.poll(() => toggle.evaluate(button => {
      const bar = button.closest("[data-shell-header]")!;
      const bounds = button.getBoundingClientRect();
      const edge = bar.getBoundingClientRect().left;
      const crumb = bar.querySelector('nav[aria-label="Breadcrumb"]')!.getBoundingClientRect().left;
      return Math.abs(bounds.left + bounds.width / 2 - edge) <= 1 && bounds.right < crumb &&
        Math.abs(crumb - edge - parseFloat(getComputedStyle(bar).paddingLeft)) <= 1;
    })).toBe(true);
    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(toggle).toBeFocused();
  }
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  for (const width of [834, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(toggle).toBeHidden();
  }
});

test("Users is one direct destination in expanded/collapsed navigation, palette and G U, retaining its view", async ({ page }) => {
  await page.goto(remembered);
  const nav = page.getByRole("navigation", { name: "Menu", exact: true });
  const users = nav.getByRole("link", { name: "Users", exact: true });
  await expect(users).toHaveCount(1);
  await expect(users).toHaveAttribute("aria-current", "page");
  await expect(users).toHaveAttribute("href", /role=Viewer/);
  await expect(nav.getByRole("link", { name: /^(All|Active|Inactive) users$/ })).toHaveCount(0);
  await nav.getByRole("link", { name: "Roles", exact: true }).click();
  await users.click();
  await expect(page).toHaveURL(isRemembered);
  await page.goBack();
  await expect(page).toHaveURL(/\/roles/);
  await page.getByRole("heading", { level: 1 }).click();
  await page.keyboard.press("g"); await page.keyboard.press("u");
  await expect(page).toHaveURL(isRemembered);
  await page.getByRole("button", { name: "Collapse sidebar", exact: true }).click();
  const roles = nav.getByRole("link", { name: "Roles", exact: true });
  // Hover once the rail has finished narrowing: a hover on a link still sliding under the pointer opens no tooltip.
  await expect(page.getByRole("complementary", { name: "Main navigation" })).toHaveJSProperty("offsetWidth", 64);
  await roles.hover();
  await expect(page.getByRole("tooltip", { name: "Roles", exact: true })).toHaveAttribute("data-side", "right");
  await page.keyboard.press("Escape");
  await roles.click();
  await users.focus();
  await expect(page.getByRole("tooltip", { name: "Users", exact: true })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(isRemembered);
  await expect(page.getByRole("menu", { name: "Users", exact: true })).toHaveCount(0);
  await page.getByRole("heading", { level: 1 }).click();
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Go to a page or task", exact: true });
  await expect(palette.getByRole("option", { name: /^Users/ })).toHaveCount(1);
  await expect(palette.getByRole("option", { name: /^(All|Active|Inactive) users/ })).toHaveCount(0);
  await palette.getByRole("option", { name: /^Users/ }).click();
  await expect(page).toHaveURL(isRemembered);
  await page.screenshot({ path: path.join(SCRATCH, "batch-a-nav-collapsed.png"), animations: "disabled" });
  expect(await axeSerious(page)).toEqual([]);
  await page.reload();
  await expect(page.getByRole("button", { name: "Expand sidebar", exact: true })).toBeVisible();
});

for (const width of [834, 390]) test(`${width}: touch navigation has one Users destination and closes after remembered navigation`, async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: AUTH_STATE, viewport: { width, height: width === 390 ? 844 : 1112 }, hasTouch: true, isMobile: width === 390 });
  try {
    const page = await context.newPage();
    await page.goto(remembered);
    // Wait for URL state to be reflected in the single source of remembered preferences.
    if (width === 834) await expect(page.getByRole("navigation", { name: "Menu", exact: true }).getByRole("link", { name: "Users", exact: true })).toHaveAttribute("href", /role=Viewer/);
    await page.getByRole("button", { name: "Open navigation", exact: true }).tap();
    const drawer = page.locator('[data-slot="drawer-content"]');
    const users = drawer.getByRole("link", { name: "Users", exact: true });
    await expect(users).toHaveCount(1);
    await expect(users).toHaveAttribute("aria-current", "page");
    await expect(users).toHaveAttribute("href", /role=Viewer/);
    await expect(drawer.getByRole("link", { name: /^(All|Active|Inactive) users$/ })).toHaveCount(0);
    await page.screenshot({ path: path.join(SCRATCH, `batch-a-nav-drawer-${width}.png`), animations: "disabled" });
    await drawer.getByRole("link", { name: "Roles", exact: true }).tap();
    await expect(drawer).toHaveCount(0);
    await page.getByRole("button", { name: "Open navigation", exact: true }).tap();
    await users.tap();
    await expect(page).toHaveURL(isRemembered);
    await expect(drawer).toHaveCount(0);
    for (const status of ["inactive", "active"]) {
      await page.goto(`/users?status=${status}`);
      await expect(page.getByRole("heading", { name: status === "active" ? "Active users" : "Inactive users", exact: true })).toBeVisible();
    }
    await expectNoHorizontalScroll(page);
  } finally { await context.close(); }
});

const GROUPS = ["Main", "Space", "Access", "Configuration", "Audit", "Personal"];
/** Group headings and their items, as the sidebar or the drawer lists them (children left out: only the top-level items). */
const groupsOf = (menu: import("@playwright/test").Locator) => menu.locator(':scope [role="group"]').evaluateAll((gs) => gs.map((g) => [
  document.getElementById(g.getAttribute("aria-labelledby")!)!.textContent,
  [...g.querySelectorAll(":scope > div > a, :scope > div > button")].filter((e) => (e as HTMLElement).offsetParent).map((e) => e.getAttribute("aria-label") ?? e.textContent),
]));

test("1440 sidebar and 390 drawer: Main, Space, Access, Configuration, Audit, Personal; Integrations under Configuration", async ({ page, browser, baseURL }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Menu", exact: true });
  await expect(nav.getByRole("link", { name: "Integrations", exact: true })).toBeVisible();
  const expected = [["Main", ["Dashboard", "Projects", "Approvals"]], ["Space", ["Members", "Reports", "API mappings"]], ["Access", ["Users", "Roles", "Permissions"]],
    ["Configuration", ["Workflows", "Integrations"]], ["Audit", ["Activity log", "Sign-in log"]], ["Personal", ["Design system", "Profile"]]];
  expect(await groupsOf(nav)).toEqual(expected);
  for (const g of GROUPS) await expect(nav.getByText(g, { exact: true })).toBeVisible();
  await expect(nav.getByText("Open API", { exact: true })).toHaveCount(0);
  // Closed, Approvals lists only Waiting for me (D5); All requests, at /approvals itself, waits until Approvals is open
  // (nav.ts listedChildren).
  for (const path of ["/", "/users", "/projects"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Waiting for me", exact: true })).toBeVisible();
    await expect(nav.getByRole("link", { name: "All requests", exact: true })).toHaveCount(0);
  }
  await page.goto("/approvals");
  await expect(nav.getByRole("link", { name: "All requests", exact: true })).toBeVisible();
  // A submenu open may make the list scroll inside the sidebar; the account menu stays on screen.
  await page.goto("/integrations");
  await expect(page.getByRole("button", { name: /, account menu$/ })).toBeInViewport({ ratio: 1 });

  const phone = await browser.newContext({ baseURL, storageState: AUTH_STATE, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  try {
    const p = await phone.newPage();
    await p.goto("/users");
    await p.getByRole("button", { name: "Open navigation", exact: true }).tap();
    const drawer = p.locator('[data-slot="drawer-content"]').getByRole("navigation", { name: "Menu", exact: true });
    await expect(drawer.getByRole("link", { name: "Integrations", exact: true })).toBeAttached();
    expect(await groupsOf(drawer)).toEqual(expected);
    await expect(drawer.getByRole("link", { name: "Waiting for me", exact: true })).toBeAttached();
    await expect(drawer.getByRole("link", { name: "All requests", exact: true })).toHaveCount(0);
  } finally { await phone.close(); }

});

/**
 * At 1440 × 900 the closed catalog menu fits the expanded sidebar without a space switcher.
 * Fixtures can create spaces earlier in the suite, so add the switcher's slot and margin back to the measured room.
 * Expanded submenus remain scrollable.
 */
test("1440 x 900, Superadmin in no space, catalog on: with no submenu open every nav item and heading fits without scrolling", async ({ page }) => {
  const nav = page.getByRole("navigation", { name: "Menu", exact: true });
  for (const path of ["/", "/users", "/projects"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Profile", exact: true })).toBeVisible();
    const m = await nav.evaluate((n) => {
      const box = [...n.querySelectorAll<HTMLElement>("*")].find((e) => /auto|scroll/.test(getComputedStyle(e).overflowY))!;
      const slot = document.querySelector('aside [data-slot="space-switcher"]')?.closest<HTMLElement>("aside > div");
      const room = box.clientHeight + (slot ? slot.offsetHeight + parseFloat(getComputedStyle(slot).marginTop) : 0);
      const top = box.getBoundingClientRect().top;
      const shown = [...n.querySelectorAll<HTMLElement>('a, [id^="nav-section-"]')].filter((e) => e.getClientRects().length);
      return { room, content: box.scrollHeight, past: shown.filter((e) => e.getBoundingClientRect().bottom - top > room + 0.5).map((e) => e.textContent) };
    });
    expect(m.content, `${path}: list height within the sidebar's room without a space switcher (${m.room} px)`).toBeLessThanOrEqual(m.room + 1);
    expect(m.past, path).toEqual([]);
  }
});

test.describe("signed in as a Viewer", () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test("1440 sidebar: no Configuration heading without workflow.view or integration.view", async ({ page }) => {
    await signIn(page, "viewer");
    await page.waitForURL((u) => u.pathname === "/");
    const nav = page.getByRole("navigation", { name: "Menu", exact: true });
    await expect(nav.getByRole("link", { name: "Users", exact: true })).toBeVisible();
    expect((await groupsOf(nav)).map(([g]) => g)).toEqual(["Main", "Access", "Audit", "Personal"]);
    await expect(nav.getByText("Configuration", { exact: true })).toHaveCount(0);
  });
});

test("1024 rail, fine pointer: every rail control and the page search button show their name on focus and on hover, and the name holds it", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: AUTH_STATE, viewport: { width: 1024, height: 768 } });
  try {
    const page = await context.newPage();
    await page.goto("/users");
    const aside = page.getByRole("complementary", { name: "Main navigation" });
    await expect(aside).toHaveJSProperty("offsetWidth", 64);
    await page.waitForLoadState("networkidle");
    const search = page.locator("[data-shell-header]").getByRole("button", { name: "Go to a page or task", exact: true });
    const controls = [...await aside.locator("a:visible, button:visible, [tabindex='0']:visible").all(), search];
    const names: string[] = [];
    for (const el of controls) {
      const name = (await el.getAttribute("aria-label"))!;
      names.push(name);
      // Keyboard: focus shows the tooltip; its text (the visible label) is part of the control's accessible name (WCAG 2.5.3).
      await el.focus();
      const tip = page.getByRole("tooltip");
      await expect(tip, name).toBeVisible();
      // The tooltip's name: its text without the aria-hidden shortcut keys (Users: "Users", not "UsersGU").
      const label = await tip.evaluate((t) => { const c = t.cloneNode(true) as HTMLElement; c.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove()); return c.textContent!.trim(); });
      expect(name, `${name} holds its visible label "${label}"`).toContain(label);
      await el.blur();
      await expect(tip, `${name}: the tooltip closes on blur`).toHaveCount(0);
      // Pointer: hover shows the same name.
      await el.hover();
      await expect(page.getByRole("tooltip", { name: label, exact: true }), name).toBeVisible();
      await page.mouse.move(1, 1, { steps: 4 }); // the rail's top corner, in steps as a hand moves (Radix closes on the move after the leave)
      await expect(tip, `${name}: the tooltip closes once the pointer leaves`).toHaveCount(0);
    }
    expect(names).toEqual(expect.arrayContaining(["Dashboard", "Approvals", "Members", "Users", "Workflows", "Integrations", "Design system", "Profile", "Go to a page or task"]));
    expect(names.some((n) => n.endsWith(", account menu"))).toBe(true);
    await page.screenshot({ path: path.join(SCRATCH, "w2-2-rail-1024.png"), animations: "disabled" });
  } finally { await context.close(); }
});

/** A space for the caller to be in, so the rail carries the space switcher and its list overflows at 768 px high. */
async function ensureSpace(page: import("@playwright/test").Page) {
  const list = await (await page.request.get("/api/spaces")).json();
  if (list.total > 0) return;
  const created = await page.request.post("/api/spaces", { headers: { "x-csrf-token": await csrfOf(page) }, data: { code: "rail-label", name: "Rail label" } });
  expect(created.ok()).toBe(true);
}

test("1024 x 768, a space, catalog on: Tab to Profile scrolls the rail and its label stays; Escape and blur still hide it", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: AUTH_STATE, viewport: { width: 1024, height: 768 } });
  try {
    const page = await context.newPage();
    await page.goto("/users");
    await ensureSpace(page);
    await page.reload();
    const aside = page.getByRole("complementary", { name: "Main navigation" });
    await expect(aside.locator('[data-slot="space-switcher"]')).toBeVisible();
    await expect(aside).toHaveJSProperty("offsetWidth", 64);
    await page.waitForLoadState("networkidle");
    const nav = page.getByRole("navigation", { name: "Menu", exact: true });
    const box = nav.locator('[class*="overflow-y"]').first();
    await box.evaluate((b) => b.scrollTo(0, 0));
    expect(await box.evaluate((b) => b.scrollHeight > b.clientHeight), "the rail overflows, so focus has to scroll it").toBe(true);
    await nav.getByRole("link", { name: "Sign-in log", exact: true }).focus();
    await page.keyboard.press("Tab"); // Design system (its menu button)
    await page.keyboard.press("Tab"); // Profile, past the rail's edge
    const profile = nav.getByRole("link", { name: "Profile", exact: true });
    await expect(profile).toBeFocused();
    await expect.poll(() => box.evaluate((b) => b.scrollTop)).toBeGreaterThan(0);
    const tip = page.getByRole("tooltip", { name: "Profile", exact: true });
    await expect(tip).toBeVisible();
    await page.waitForTimeout(500); // the scroll's events have run: the label is still there
    await expect(tip).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(tip).toHaveCount(0);
    await expect(profile).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(tip).toBeVisible();
    await page.keyboard.press("Shift+Tab"); // blur
    await expect(tip).toHaveCount(0);
  } finally { await context.close(); }
});

for (const [label, options] of [
  ["390 phone", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }],
  ["1024 touch tablet", { viewport: { width: 1024, height: 844 }, hasTouch: true }],
] as const) test(`${label} drawer: one Escape on the account button closes the drawer, also after the account menu was opened and closed`, async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: AUTH_STATE, ...options });
  try {
    const page = await context.newPage();
    await page.goto("/users");
    await expect(page.getByRole("heading", { level: 1, name: "Users" })).toBeVisible();
    const opener = page.getByRole("button", { name: "Open navigation", exact: true });
    const drawer = page.getByRole("dialog", { name: "Navigation" });
    const account = drawer.getByRole("button", { name: /, account menu$/ });
    for (const viaMenu of [false, true]) {
      await opener.tap();
      await expect(drawer).toBeVisible();
      await account.focus();
      if (viaMenu) {
        await page.keyboard.press("Enter");
        await expect(page.getByRole("menu")).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(page.getByRole("menu")).toHaveCount(0);
        await expect(account).toBeFocused();
      }
      await page.keyboard.press("Escape");
      await expect(drawer, viaMenu ? "after the account menu" : "first Escape").toHaveCount(0);
      await expect(opener).toBeFocused();
    }
  } finally { await context.close(); }
});

for (const colorScheme of ["light", "dark"] as const) test(`1024 rail, ${colorScheme}: the account button opened by keyboard keeps its open fill`, async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: AUTH_STATE, viewport: { width: 1024, height: 768 }, colorScheme });
  try {
    const page = await context.newPage();
    await page.goto("/users");
    await page.waitForLoadState("networkidle");
    await page.mouse.move(600, 400);
    // By CSS, not role: the open menu hides the rest of the page from the accessibility tree.
    const account = page.locator('aside button[aria-label$=", account menu"]');
    const fill = () => account.evaluate((b) => getComputedStyle(b).backgroundColor);
    const resting = await fill();
    await account.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menu")).toBeVisible();
    await expect(account).toHaveAttribute("aria-expanded", "true");
    await expect(account).toHaveAttribute("data-state", "open");
    const tray = await page.evaluate(() => { const d = document.createElement("div"); d.className = "bg-tray"; document.body.append(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c; });
    await expect.poll(fill).toBe(tray);
    expect(tray).not.toBe(resting);
    await page.keyboard.press("Escape");
    await expect(account).toBeFocused();
  } finally { await context.close(); }
});

/** Tab from the item before to `name` on the rail (a keyboard focus, so its label opens). */
async function tabTo(page: import("@playwright/test").Page, before: string, name: string, role: "link" | "button" = "link") {
  const nav = page.getByRole("navigation", { name: "Menu", exact: true });
  await nav.getByRole("link", { name: before, exact: true }).focus();
  await page.keyboard.press("Tab");
  const item = nav.getByRole(role, { name, exact: true });
  await expect(item).toBeFocused();
  await expect(page.getByRole("tooltip", { name, exact: true })).toBeVisible();
  return item;
}

for (const colorScheme of ["light", "dark"] as const) test(`1024 rail, ${colorScheme}: a click on the keyboard-focused current-page link closes its label, and it stays closed once the pointer leaves`, async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: AUTH_STATE, viewport: { width: 1024, height: 768 }, colorScheme });
  try {
    const page = await context.newPage();
    await page.goto("/users");
    await page.waitForLoadState("networkidle");
    const users = await tabTo(page, "API mappings", "Users");
    await expect(users).toHaveAttribute("aria-current", "page");
    await users.click(); // the page it is on: no route change, focus stays
    await expect(users).toBeFocused();
    await page.mouse.move(600, 400, { steps: 4 });
    await page.waitForTimeout(400);
    await expect(page.getByRole("tooltip")).toHaveCount(0);
  } finally { await context.close(); }
});

test("1024 rail: a pointer press closes the label of a keyboard-focused link to another page, a rail menu, the page search and the account; a tap does too", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: AUTH_STATE, viewport: { width: 1024, height: 768 } });
  try {
    const page = await context.newPage();
    const away = async () => { await page.mouse.move(600, 400, { steps: 4 }); await page.waitForTimeout(400); };
    await page.goto("/users");
    await page.waitForLoadState("networkidle");
    // Another page: the route changes.
    await (await tabTo(page, "Users", "Roles")).click();
    await expect(page).toHaveURL(/\/roles$/);
    await away();
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    // A rail menu: the press opens its menu, the label goes and does not come back when the menu closes.
    const workflows = await tabTo(page, "Permissions", "Workflows", "button");
    await workflows.click();
    await expect(page.getByRole("menu", { name: "Workflows" })).toBeVisible();
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(workflows).toBeFocused(); // the menu hands focus back after its exit animation
    await away();
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    // The page search button and the account avatar (plain tooltips): a press closes the label.
    const search = page.locator("[data-shell-header]").getByRole("button", { name: "Go to a page or task", exact: true });
    await search.focus();
    await expect(page.getByRole("tooltip", { name: "Go to a page or task" })).toBeVisible();
    await search.click();
    await expect(page.getByRole("dialog", { name: "Go to a page or task" })).toBeVisible();
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await page.keyboard.press("Escape");
    const account = page.locator('aside button[aria-label$=", account menu"]');
    await account.focus();
    await expect(page.getByRole("tooltip")).toHaveCount(1);
    await account.click();
    await expect(page.getByRole("menu")).toBeVisible();
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await page.keyboard.press("Escape");
  } finally { await context.close(); }
  const touch = await browser.newContext({ baseURL, storageState: AUTH_STATE, viewport: { width: 1024, height: 768 }, hasTouch: true });
  try {
    const page = await touch.newPage();
    await page.goto("/users");
    await page.waitForLoadState("networkidle");
    const users = await tabTo(page, "API mappings", "Users");
    await users.tap();
    await page.waitForTimeout(400);
    await expect(page.getByRole("tooltip")).toHaveCount(0);
  } finally { await touch.close(); }
});
