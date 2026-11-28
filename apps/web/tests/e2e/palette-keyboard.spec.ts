import { expect, type Locator, type Page, test } from "@playwright/test";
import { AUTH_STATE } from "./global-setup";

/**
 * Keyboard path through the page palette (cmdk) and arrival focus after a route change (components/shell/arrival-focus.tsx).
 * Pinned: run it on every cmdk, Radix or React upgrade; it holds what the palette's keyboard contract is, not how cmdk
 * renders it. Before arrival focus a palette Enter left focus on the body and Filters on Users was 21 Tabs away.
 */
test.use({ storageState: AUTH_STATE });

const palette = (page: Page) => page.getByRole("dialog", { name: "Search pages", exact: true });
const h1 = (page: Page, name: string) => page.getByRole("heading", { level: 1, name, exact: true });
const nav = (page: Page) => page.getByRole("navigation", { name: "Menu", exact: true });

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

test("palette: Esc returns focus to what opened it (the top bar button, or the control focused before ⌘K)", async ({ page }) => {
  await load(page, "/users", "Users");
  const search = page.getByRole("button", { name: "Search pages", exact: true });
  await search.focus();
  await page.keyboard.press("Enter");
  await expect(palette(page).getByRole("combobox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);
  await expect(search).toBeFocused();

  const roles = nav(page).getByRole("link", { name: "Roles", exact: true });
  await roles.focus();
  await page.keyboard.press("ControlOrMeta+k");
  await expect(palette(page).getByRole("combobox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);
  await expect(roles).toBeFocused();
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
