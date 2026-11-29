import { expect, type Locator, type Page, test } from "@playwright/test";
import { AUTH_STATE } from "./global-setup";
import { settleAnimations, signIn } from "./helpers";

/**
 * Keyboard path through the page palette (cmdk) and arrival focus after a route change (components/shell/arrival-focus.tsx).
 * Pinned: run it on every cmdk, Radix or React upgrade; it holds what the palette's keyboard contract is, not how cmdk
 * renders it. Before arrival focus a palette Enter left focus on the body and Filters on Users was 21 Tabs away.
 * The palette cases run in the desktop, tablet and mobile projects; the ones that need the persistent sidebar on desktop.
 */
test.use({ storageState: AUTH_STATE });

const palette = (page: Page) => page.getByRole("dialog", { name: "Go to a page or task", exact: true });
const h1 = (page: Page, name: string) => page.getByRole("heading", { level: 1, name, exact: true });
const nav = (page: Page) => page.getByRole("navigation", { name: "Menu", exact: true });
const searchButton = (page: Page) => page.getByRole("button", { name: "Go to a page or task", exact: true });

async function load(page: Page, path: string, title: string) {
  await page.goto(path);
  await expect(h1(page, title)).toBeVisible();
  await page.waitForLoadState("networkidle"); // hydrated: the shortcuts listen from then on
}

/** Focus is on the page heading, drawn (focus-visible), in the viewport and on top (no sticky layer over it, 2.4.11). */
async function arrivedAt(page: Page, heading: Locator) {
  await expect(heading).toBeFocused();
  expect(await heading.evaluate((el) => el.matches(":focus-visible"))).toBe(true);
  await expect(heading).toBeInViewport();
  expect(await heading.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + Math.min(r.width, 40) / 2, r.top + r.height / 2);
    return !!hit && el.contains(hit);
  })).toBe(true);
}

/** The next Tab lands in the page content, not back in the shell. */
async function nextTabInPage(page: Page) {
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => !!document.activeElement?.closest("#content"))).toBe(true);
}

/**
 * Holds the client navigation to `path` (its RSC request) until `arrive()`, and turns away its prefetch, so the
 * address stays where it was while the request is out. `arrive()` releases it and waits until arrival has looked.
 */
async function holdPath(page: Page, path: string, title: string) {
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  let sent!: () => void;
  const requested = new Promise<void>((r) => (sent = r));
  await page.route((url) => url.pathname === path, async (route) => {
    const h = route.request().headers();
    if (h.rsc === "1" && h["next-router-prefetch"]) return route.abort();
    if (h.rsc === "1") { sent(); await held; }
    await route.continue();
  });
  return {
    requested,
    async arrive() {
      release();
      await expect(h1(page, title)).toBeVisible();
      await page.waitForTimeout(500); // arrival looks for the heading on each frame
    },
  };
}
const holdUsers = (page: Page) => holdPath(page, "/users", "Users");

/** Next's route announcer (an assertive live region in a shadow root): its text while it is exposed, else null. */
const announced = (page: Page) => page.evaluate(() => {
  const host = document.querySelector("next-route-announcer");
  const live = host?.shadowRoot?.firstElementChild;
  if (!host || !live || getComputedStyle(host).display === "none" || live.getAttribute("aria-live") !== "assertive") return null;
  return live.textContent ?? "";
});

test("palette: open, type, arrows, Enter lands on the page heading; the next Tab is in the page", async ({ page }) => {
  await load(page, "/", "Dashboard");
  await page.keyboard.press("ControlOrMeta+k");
  const input = palette(page).getByRole("combobox");
  await expect(input).toBeFocused();
  await page.keyboard.type("Users");
  const options = palette(page).getByRole("option");
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  const count = await options.count();
  await page.keyboard.press("ArrowDown");
  // cmdk loops: with one match ArrowDown stays on it, with more it moves to the second.
  await expect(options.nth(count > 1 ? 1 : 0)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowUp");
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  await expect(options.first()).toHaveText(/^Users/);
  await expect(input).toBeFocused(); // arrows move the highlight, never the focus
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/users/);
  await expect(palette(page)).toHaveCount(0);
  await arrivedAt(page, h1(page, "Users"));
  await nextTabInPage(page);
});

test("palette: Integrations is found by its name and by its former name Open API, and lands on its heading, title and breadcrumb", async ({ page }) => {
  await load(page, "/", "Dashboard");
  await page.keyboard.press("ControlOrMeta+k");
  const input = palette(page).getByRole("combobox");
  await expect(input).toBeFocused();
  for (const q of ["integrations", "open api"]) {
    await input.fill(q);
    await expect(palette(page).getByRole("option").first()).toHaveText(/^Integrations\s*G\s*O$/);
    await expect(palette(page).getByRole("option", { name: /Open API/ })).toHaveCount(0);
  }
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/integrations$/);
  await arrivedAt(page, h1(page, "Integrations"));
  await expect(page).toHaveTitle(/^Integrations · /);
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toHaveText("Integrations");
  await expect(page.getByRole("navigation", { name: "Integrations", exact: true })).toBeVisible(); // the Connectors / Call log tabs
});

test("palette: Esc returns focus to the top bar button that opened it", async ({ page }) => {
  await load(page, "/users", "Users");
  await searchButton(page).focus();
  await page.keyboard.press("Enter");
  await expect(palette(page).getByRole("combobox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);
  await expect(searchButton(page)).toBeFocused();
});

test("palette: Esc after its opener went away lands on the visible search button, not the body", async ({ page }) => {
  await load(page, "/users", "Users");
  await page.evaluate(() => { const b = document.createElement("button"); b.id = "gone-opener"; b.textContent = "Opener"; document.querySelector("#content")!.prepend(b); b.focus(); });
  await page.keyboard.press("ControlOrMeta+k");
  await expect(palette(page).getByRole("combobox")).toBeFocused();
  await page.evaluate(() => document.getElementById("gone-opener")!.remove());
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);
  await expect(searchButton(page)).toBeFocused();
});

test("palette action: Create user is listed under Actions, found by its label, and lands on its page heading; it only navigates", async ({ page }) => {
  await load(page, "/", "Dashboard");
  const mutations: string[] = [];
  page.on("request", (r) => { if (r.method() !== "GET" && r.method() !== "HEAD") mutations.push(`${r.method()} ${r.url()}`); });
  await page.keyboard.press("ControlOrMeta+k");
  const input = palette(page).getByRole("combobox");
  await expect(input).toBeFocused();
  const actions = palette(page).getByRole("group", { name: "Actions", exact: true });
  await expect(actions.getByRole("option", { name: "Create user", exact: true })).toBeVisible();
  await expect(palette(page).getByRole("group", { name: "Pages", exact: true }).getByRole("option", { name: "Create user" })).toHaveCount(0);
  const status = palette(page).getByRole("status");
  const all = await palette(page).getByRole("option").count();
  await expect(status).toHaveText(`${all} results`); // the count read out includes the actions
  await page.keyboard.type("Create user");
  await expect(status).toHaveText(/^\d+ results?$/);
  expect(Number((await status.textContent())!.split(" ")[0])).toBe(await palette(page).getByRole("option").count());
  await expect(palette(page).getByRole("option").first()).toHaveAccessibleName("Create user");
  await expect(palette(page).getByRole("option").first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/users\/new$/);
  await arrivedAt(page, h1(page, "New user"));
  await expect(page).toHaveTitle(/^New user · /); // the page's name, as its heading says: the action's verb names the task
  expect(mutations).toEqual([]);
});

/** The id aria-activedescendant names, and the id of the option drawn as selected (cmdk's aria-selected). */
const activeAndSelected = (page: Page) => palette(page).evaluate((dialog) => ({
  active: dialog.querySelector('[role="combobox"]')?.getAttribute("aria-activedescendant") ?? null,
  selected: dialog.querySelector('[role="option"][aria-selected="true"]')?.id ?? null,
}));
async function expectActiveIsSelected(page: Page, when: string) {
  await expect.poll(() => activeAndSelected(page), when).toEqual({ active: expect.any(String), selected: expect.any(String) });
  const { active, selected } = await activeAndSelected(page);
  expect(active, when).toBe(selected);
}

test("palette: aria-activedescendant names the option drawn as selected on open, after typing, after clearing and after arrows (4.1.2)", async ({ page }) => {
  await load(page, "/", "Dashboard");
  await page.keyboard.press("ControlOrMeta+k");
  const input = palette(page).getByRole("combobox");
  await expect(input).toBeFocused();
  await expectActiveIsSelected(page, "on open");
  await page.keyboard.type("Pro");
  await expectActiveIsSelected(page, "after typing a page");
  await input.fill("");
  await expectActiveIsSelected(page, "after clearing the query");
  await page.keyboard.press("ArrowDown");
  await expectActiveIsSelected(page, "after ArrowDown");
  await page.keyboard.press("ArrowUp");
  await expectActiveIsSelected(page, "after ArrowUp");
  await input.fill("Create project");
  await expectActiveIsSelected(page, "after typing an action");
  await expect(palette(page).getByRole("option", { selected: true })).toHaveAccessibleName("Create project");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/projects\/new$/);
  // one name for the page: its heading, its title (what the route announcer reads) and the breadcrumb's last crumb
  await arrivedAt(page, h1(page, "New project"));
  await expect(page).toHaveTitle(/^New project · /);
  await expect(page.getByRole("navigation", { name: "Breadcrumb", exact: true }).locator('[aria-current="page"]')).toHaveText("New project"); // on a phone in the DOM, not shown
});

test("palette: choosing the page already open returns focus to the opener, not the body", async ({ page }) => {
  await load(page, "/users", "Users");
  await searchButton(page).focus();
  await page.keyboard.press("Enter");
  await expect(palette(page).getByRole("combobox")).toBeFocused();
  await page.keyboard.type("Users");
  await expect(palette(page).getByRole("option").first()).toHaveText(/^Users/);
  await page.keyboard.press("Enter");
  await expect(palette(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/users$/);
  await expect(searchButton(page)).toBeFocused();
});

test("palette: Stay on a form's leave question after a palette choice returns focus to the opener; Leave lands on the new page", async ({ page }) => {
  await load(page, "/projects/new", "New project");
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Unsaved project");
  await searchButton(page).focus();
  await page.keyboard.press("Enter");
  await expect(palette(page).getByRole("combobox")).toBeFocused();
  await page.keyboard.type("Users");
  await expect(palette(page).getByRole("option").first()).toHaveText(/^Users/);
  await page.keyboard.press("Enter");
  const leave = page.getByRole("dialog", { name: "Leave without saving" });
  await expect(leave).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(leave).toHaveCount(0);
  await expect(page).toHaveURL(/\/projects\/new$/);
  await expect(searchButton(page)).toBeFocused();
  await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Unsaved project");

  await page.keyboard.press("Enter");
  await expect(palette(page).getByRole("combobox")).toBeFocused();
  await page.keyboard.type("Users");
  await expect(palette(page).getByRole("option").first()).toHaveText(/^Users/);
  await page.keyboard.press("Enter");
  await expect(leave).toBeVisible();
  await leave.getByRole("button", { name: "Leave page", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/users$/);
  await expect(leave).toHaveCount(0); // its exit fade covers the page until it is gone
  await settleAnimations(page); // and the page transition that brings Users in
  await arrivedAt(page, h1(page, "Users"));
});

test.describe("palette actions for a Viewer", () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test("a Viewer is offered no Create user, and the page answers 404 when reached by its address", async ({ page }) => {
    await signIn(page, "viewer@example.com");
    await expect(h1(page, "Dashboard")).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.keyboard.press("ControlOrMeta+k");
    await expect(palette(page).getByRole("combobox")).toBeFocused();
    await expect(palette(page).getByRole("option", { name: "Users", exact: true })).toBeVisible();
    await expect(palette(page).getByRole("group", { name: "Actions", exact: true })).toHaveCount(0);
    await page.keyboard.type("Create user");
    await expect(palette(page).getByRole("option", { name: "Create user" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    const res = await page.goto("/users/new");
    expect(res?.status()).toBe(404);
  });
});

test.describe("desktop: persistent sidebar", () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== "desktop", "the sidebar and its links are on screen from 1280 px"));

  test("palette: Esc returns focus to a sidebar link focused before ⌘K, or to the search button once the window narrowed", async ({ page }) => {
    await load(page, "/users", "Users");
    const roles = nav(page).getByRole("link", { name: "Roles", exact: true });
    await roles.focus();
    await page.keyboard.press("ControlOrMeta+k");
    await expect(palette(page).getByRole("combobox")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(palette(page)).toHaveCount(0);
    await expect(roles).toBeFocused();

    await roles.focus();
    await page.keyboard.press("ControlOrMeta+k");
    await expect(palette(page).getByRole("combobox")).toBeFocused();
    await page.setViewportSize({ width: 390, height: 844 }); // the sidebar, and the link that opened the palette, hide
    await page.keyboard.press("Escape");
    await expect(palette(page)).toHaveCount(0);
    await expect(searchButton(page)).toBeFocused();
  });

  test("sidebar link and G shortcut land on the page heading too; no new Tab stop, the skip link still works", async ({ page }) => {
    await load(page, "/users", "Users");
    await nav(page).getByRole("link", { name: "Roles", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/roles/);
    await arrivedAt(page, h1(page, "Roles"));
    await nextTabInPage(page);

    await h1(page, "Roles").focus();
    await page.keyboard.press("g"); await page.keyboard.press("u");
    await expect(page).toHaveURL(/\/users/);
    await arrivedAt(page, h1(page, "Users"));
    await nextTabInPage(page);

    // The heading takes focus from script only: no new Tab stop.
    await expect(h1(page, "Users")).toHaveAttribute("tabindex", "-1");

    // A document load starts at the top: the first Tab is the skip link, and it moves the Tab order to the content.
    await load(page, "/roles", "Roles");
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "Skip to content", exact: true });
    await expect(skip).toBeFocused();
    await page.keyboard.press("Enter");
    await nextTabInPage(page);
  });

  test("a Tab while the next page is still loading keeps that control focused when the page arrives", async ({ page }) => {
    const users = await holdUsers(page);
    await load(page, "/", "Dashboard");
    await nav(page).getByRole("link", { name: "Users", exact: true }).focus();
    await page.keyboard.press("Enter");
    await users.requested;
    await expect(page).toHaveURL(/\/$/);
    await page.keyboard.press("Tab");
    const roles = nav(page).getByRole("link", { name: "Roles", exact: true });
    await expect(roles).toBeFocused();
    await users.arrive();
    await expect(roles).toBeFocused();
  });

  test("a Tab to a second link to the same page while it loads keeps that link focused (Workflows and its Workflows child)", async ({ page }) => {
    const workflows = await holdPath(page, "/workflows", "Workflows");
    await load(page, "/workflows/rules", "Approval rules");
    const parent = nav(page).locator('a[aria-label="Workflows"]');
    const child = nav(page).locator('a[href="/workflows"]:not([aria-label])');
    await expect(child).toHaveAccessibleName("Workflows");
    await parent.focus();
    await page.keyboard.press("Enter");
    await workflows.requested;
    await expect(page).toHaveURL(/\/workflows\/rules$/);
    await page.keyboard.press("Tab");
    await expect(child).toBeFocused();
    await workflows.arrive();
    await expect(page).toHaveURL(/\/workflows$/);
    await expect(child).toBeFocused();
  });

  test("Enter on the Users breadcrumb, then Shift+Tab to the sidebar Users link while Users loads: that link keeps focus", async ({ page }) => {
    const users = await holdUsers(page);
    await load(page, "/users/new", "New user");
    const crumb = page.getByRole("navigation", { name: "Breadcrumb", exact: true }).getByRole("link", { name: "Users", exact: true });
    const side = nav(page).getByRole("link", { name: "Users", exact: true });
    await crumb.focus();
    await page.keyboard.press("Enter");
    await users.requested;
    await expect(page).toHaveURL(/\/users\/new$/);
    for (let i = 0; i < 30 && !(await side.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Shift+Tab");
    await expect(side).toBeFocused();
    await users.arrive();
    await expect(page).toHaveURL(/\/users$/);
    await expect(side).toBeFocused();
  });

  test("Enter on the Users breadcrumb lands on the Users heading", async ({ page }) => {
    await load(page, "/users/new", "New user");
    await page.getByRole("navigation", { name: "Breadcrumb", exact: true }).getByRole("link", { name: "Users", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/users$/);
    await arrivedAt(page, h1(page, "Users"));
  });

  test("Enter on a sidebar link whose page shares its path with a second link still lands on the heading", async ({ page }) => {
    await load(page, "/workflows/rules", "Approval rules");
    await nav(page).locator('a[aria-label="Workflows"]').focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/workflows$/);
    await arrivedAt(page, h1(page, "Workflows"));
  });

  /** Users is on its way (its request held, the address still /) and focus is on the Roles link. */
  async function usersPendingOnRoles(page: Page) {
    const users = await holdUsers(page);
    await load(page, "/", "Dashboard");
    await nav(page).getByRole("link", { name: "Users", exact: true }).focus();
    await page.keyboard.press("Enter");
    await users.requested;
    const roles = nav(page).getByRole("link", { name: "Roles", exact: true });
    await roles.focus();
    return { users, roles };
  }

  test("a new-tab click on another link while the next page loads does not steal focus", async ({ page }) => {
    const { users, roles } = await usersPendingOnRoles(page);
    // A real ⌘/Ctrl-click, which Next's Link leaves to the browser (a new tab). The tab itself is incidental and, under
    // load, slow to appear, so a window listener (bubbling, after React's handlers) cancels only that default action.
    await page.evaluate(() => window.addEventListener("click", (e) => e.preventDefault(), { once: true }));
    await roles.click({ modifiers: ["ControlOrMeta"] });
    expect(page.context().pages()).toHaveLength(1);
    await expect(roles).toBeFocused();
    await expect(page).toHaveURL(/\/$/); // this tab is still on its way to Users
    await users.arrive();
    await expect(roles).toBeFocused();
  });

  test("a cancelled click on another link while the next page loads does not steal focus", async ({ page }) => {
    const { users, roles } = await usersPendingOnRoles(page);
    await roles.evaluate((a) => a.addEventListener("click", (e) => e.preventDefault(), { once: true }));
    await roles.click(); // a click the page cancels: no navigation
    await expect(page).toHaveURL(/\/$/);
    await users.arrive();
    await expect(roles).toBeFocused();
  });

  test("a G shortcut refused by the leave guard leaves nothing that moves focus on a later route change", async ({ page }) => {
    await load(page, "/projects/new", "New project");
    await page.getByRole("textbox", { name: "Name", exact: true }).fill("Unsaved project");
    const roles = nav(page).getByRole("link", { name: "Roles", exact: true });
    await roles.focus();
    await page.keyboard.press("g"); await page.keyboard.press("u");
    const leave = page.getByRole("dialog", { name: "Leave without saving" });
    await leave.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(leave).toHaveCount(0);
    await expect(page).toHaveURL(/\/projects\/new$/);
    // A later route change to the same place, asked for by code that marks nothing, with focus on the same link.
    await page.getByRole("textbox", { name: "Name", exact: true }).fill("");
    await roles.focus();
    await page.evaluate(() => (window as unknown as { next: { router: { push: (h: string) => void } } }).next.router.push("/users"));
    await expect(h1(page, "Users")).toBeVisible();
    await page.waitForTimeout(500); // arrival looks for the heading on each frame
    await expect(roles).toBeFocused();
  });

  test("Stay after a palette choice whose opener was hidden meanwhile lands on the visible search button, not the body", async ({ page }) => {
    await load(page, "/projects/new", "New project");
    await page.getByRole("textbox", { name: "Name", exact: true }).fill("Draft review");
    const roles = nav(page).getByRole("link", { name: "Roles", exact: true });
    await roles.focus();
    await page.keyboard.press("ControlOrMeta+k");
    await expect(palette(page).getByRole("combobox")).toBeFocused();
    await page.keyboard.type("Users");
    await expect(palette(page).getByRole("option").first()).toHaveText(/^Users/);
    await page.keyboard.press("Enter");
    const leave = page.getByRole("dialog", { name: "Leave without saving" });
    await expect(leave).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 }); // the sidebar, and the link that opened the palette, hide
    await page.keyboard.press("Escape");
    await expect(leave).toHaveCount(0);
    await expect(page).toHaveURL(/\/projects\/new$/);
    await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Draft review");
    await expect(searchButton(page)).toBeFocused();
  });

  test("Back to a scrolled list restores its position and leaves focus alone", async ({ page }) => {
    await load(page, "/users", "Users");
    await page.evaluate(() => window.scrollTo(0, 650));
    const y = await page.evaluate(() => window.scrollY);
    expect(y).toBeGreaterThan(0);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("g"); await page.keyboard.press("r");
    await expect(h1(page, "Roles")).toBeVisible();
    await page.goBack();
    await expect(h1(page, "Users")).toBeVisible();
    await page.waitForTimeout(500);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(y);
    await expect(h1(page, "Users")).not.toBeFocused();
  });
});

test.describe("route announcement where focus does not move", () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== "desktop", "own browser contexts at fixed widths"));

  test.describe("signed in as a Viewer", () => {
    test.use({ storageState: { cookies: [], origins: [] } });
    test("a page the role can't open, reached in the app, is announced", async ({ page }) => {
      await signIn(page, "viewer@example.com");
      await expect(h1(page, "Dashboard")).toBeVisible();
      await page.waitForLoadState("networkidle");
      await page.evaluate(() => (window as unknown as { next: { router: { push: (h: string) => void } } }).next.router.push("/roles"));
      await expect(h1(page, "Page not found")).toBeVisible();
      await expect.poll(() => announced(page)).toContain("Page not found");
    });
  });

  test("1024 px touch drawer: the menu button keeps focus and the new page is announced", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, storageState: AUTH_STATE, viewport: { width: 1024, height: 768 }, hasTouch: true });
    try {
      const page = await context.newPage();
      await load(page, "/", "Dashboard");
      await page.getByRole("button", { name: "Open navigation", exact: true }).tap();
      await page.locator('[data-slot="drawer-content"]').getByRole("link", { name: "Users", exact: true }).tap();
      await expect(h1(page, "Users")).toBeVisible();
      await expect.poll(() => announced(page)).toContain("Users");
    } finally { await context.close(); }
  });
});
