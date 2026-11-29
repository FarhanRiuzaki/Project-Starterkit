import { expect, type Page, test } from "@playwright/test";
import { AUTH_STATE } from "./global-setup";

/**
 * WCAG 2.4.3 in the shared confirm dialog (packages/ui/src/ds/confirm-action-dialog.tsx), on the Users bulk action:
 * - Cancel or Escape returns focus to the control that opened it (the inline Deactivate at 1440 px, More bulk actions
 *   where the actions fold into it), never the body. Before, at desktop width focus fell to the body: the dialog has no
 *   Radix trigger and users-action-dialog.tsx covered only the folded and hidden toolbar.
 * - While the action runs, its button keeps focus (aria-disabled and aria-busy, not the native disabled that dropped focus
 *   to the body) and a second press sends nothing; once it answers, focus moves on as the page decides.
 * The same holds on every screen that uses the dialog (OTHERS: a sample of them, each of which left focus on the body).
 * Runs in the desktop project; each width is its own context (390 px with touch, like the mobile project).
 */
test.use({ storageState: AUTH_STATE, reducedMotion: "reduce" });

const bulkOf = (page: Page) => page.getByRole("region", { name: "Bulk actions", exact: true });
const active = (page: Page) => page.evaluate(() => {
  const e = document.activeElement as HTMLElement | null;
  return !e || e === document.body ? "body" : (e.getAttribute("aria-label") || e.textContent || e.tagName).trim();
});

async function openDeactivate(page: Page, width: number) {
  await page.goto("/users");
  const admin = page.getByRole("table", { name: "Users", exact: true }).getByRole("checkbox", { name: "Select Admin User", exact: true });
  if (width < 768) await admin.locator("..").tap(); else await admin.check();
  const inline = bulkOf(page).getByRole("button", { name: "Deactivate", exact: true });
  const more = bulkOf(page).getByRole("button", { name: "More bulk actions", exact: true });
  await expect(inline.or(more).filter({ visible: true }).first()).toBeVisible();
  const opener = (await inline.isVisible()) ? inline : more;
  if (opener === more) { await more.click(); await page.getByRole("menuitem", { name: "Deactivate", exact: true }).click(); }
  else { await inline.focus(); await page.keyboard.press("Enter"); }
  await expect(page.getByRole("dialog", { name: "Deactivate 1 user", exact: true })).toBeVisible();
  return opener === more ? "More bulk actions" : "Deactivate";
}

for (const [width, height] of [[1440, 900], [1024, 768], [390, 844]] as const) for (const how of ["Cancel", "Escape"] as const) {
  test(`${how} in the bulk confirmation returns focus to its opener at ${width} px`, async ({ browser, baseURL }) => {
    const touch = width < 768;
    const context = await browser.newContext({ baseURL, storageState: AUTH_STATE, reducedMotion: "reduce", viewport: { width, height }, hasTouch: touch, isMobile: touch });
    const page = await context.newPage();
    try {
      const opener = await openDeactivate(page, width);
      const dialog = page.getByRole("dialog");
      if (how === "Cancel") await dialog.getByRole("button", { name: "Cancel", exact: true }).click(); else await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect.poll(() => active(page)).toBe(opener);
      await page.waitForTimeout(600); // nothing takes it away afterwards
      expect(await active(page)).toBe(opener);
    } finally { await context.close(); }
  });
}

/** Other screens on the same shared dialog, opened from a button, from a field-holding dialog (autoFocus) and from menus. */
const OTHERS: { name: string; path: string; open: (page: Page) => Promise<void>; opener: string }[] = [
  { name: "Create role (its name field takes focus as it opens)", path: "/roles", opener: "Create role",
    open: async (page) => { await page.getByRole("button", { name: "Create role", exact: true }).click(); } },
  { name: "Create permissions", path: "/permissions", opener: "Create permissions",
    open: async (page) => { await page.getByRole("button", { name: "Create permissions", exact: true }).click(); } },
  { name: "Delete project, from its row menu", path: "/projects", opener: "Actions for Apollo",
    open: async (page) => { await page.getByRole("button", { name: "Actions for Apollo", exact: true }).click(); await page.getByRole("menuitem", { name: "Delete project", exact: true }).click(); } },
  { name: "Save view, from the Views menu", path: "/users", opener: "Views",
    open: async (page) => { await page.getByRole("button", { name: "Views", exact: true }).click(); await page.getByRole("menuitem", { name: "Save view as…", exact: true }).click(); } },
];
for (const o of OTHERS) for (const how of ["Cancel", "Escape"] as const) test(`${how} in ${o.name} returns focus to ${o.opener}`, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(o.path);
  await page.waitForLoadState("networkidle");
  await o.open(page);
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  if (how === "Cancel") await dialog.getByRole("button", { name: "Cancel", exact: true }).click(); else await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect.poll(() => active(page)).toBe(o.opener);
});

test("while the bulk action runs its button keeps focus and a second press sends nothing; afterwards focus is not on the body", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openDeactivate(page, 1440);
  let posts = 0;
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  // Answered here, never sent: the shared E2E database keeps Admin User active.
  await page.route("**/api/users/bulk", async (route) => { posts++; await held; await route.fulfill({ json: { done: [], skipped: [] } }); });
  const dialog = page.getByRole("dialog");
  const submit = dialog.getByRole("button", { name: "Deactivate users", exact: true });
  await submit.click();
  await expect.poll(() => posts).toBe(1);
  for (const at of [600, 1200]) {
    await page.waitForTimeout(600);
    expect(await active(page), `focus on the action at ${at} ms`).toBe("Deactivate users");
  }
  await expect(submit).toHaveAttribute("aria-busy", "true");
  await expect(submit).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Enter");
  await submit.click({ force: true });
  await page.waitForTimeout(300);
  expect(posts, "a second press while it runs sends nothing").toBe(1);
  release();
  await expect(dialog).toBeHidden();
  await expect.poll(() => active(page)).not.toBe("body");
  expect(posts).toBe(1);
});
