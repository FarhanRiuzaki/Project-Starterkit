import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import type { RequestViewDto } from "@starterkit/shared/contracts/approvals";
import { AUTH_STATE } from "./global-setup";
import { axeSerious, csrfOf, demoIds, expectNoHorizontalScroll, SEED, settleAnimations, signIn } from "./helpers";

// W2-1 (D9 composition): User detail puts what an admin acts on before reference, and an empty section is one line;
// the approval request shows what was said before the decision, and its facts stay label-beside-value on a phone.
test.use({ storageState: AUTH_STATE, reducedMotion: "reduce" });
const section = (page: Page, title: string) => page.getByRole("heading", { name: title, exact: true, level: 2 }).locator("xpath=ancestor::section[1]");

for (const colorScheme of ["light", "dark"] as const) test(`Role permissions ${colorScheme}: the read-only notice stays clear of the table on every side`, async ({ page, baseURL }) => {
  await page.emulateMedia({ colorScheme });
  const { superadminRole } = await demoIds(baseURL);
  await page.goto(`/roles/${superadminRole}`);
  const panel = section(page, "Permissions");
  const notice = panel.getByText("Superadmin always holds every permission, so this role can't be changed.", { exact: true }).locator("..");
  await expect(notice).toBeVisible();
  await settleAnimations(page);
  const box = (await notice.boundingBox())!;
  const grid = (await panel.getByRole("grid", { name: "Permissions of Superadmin · In the app", exact: true }).boundingBox())!;
  const card = (await notice.locator("../..").boundingBox())!;
  // Check rendered geometry, including wrapped copy on phones; the matrix keeps its full-width scroll surface.
  expect(grid.y - box.y - box.height).toBeGreaterThanOrEqual(11);
  expect(box.y - card.y).toBeGreaterThanOrEqual(11);
  expect(box.x - card.x).toBeGreaterThanOrEqual(11);
  expect(card.x + card.width - box.x - box.width).toBeGreaterThanOrEqual(11);
  await expectNoHorizontalScroll(page);
});

for (const colorScheme of ["light", "dark"] as const) test(`Global notice tones ${colorScheme}: semantic colors, readable copy and reduced motion`, async ({ page }) => {
  await page.emulateMedia({ colorScheme });
  await page.goto("/ds/data#ds-data");
  const panel = section(page, "Notices");
  await expect(panel).toBeVisible();
  const colors = await panel.locator('[data-slot="notice"]').evaluateAll((nodes) => nodes.map((node) => {
    const style = getComputedStyle(node), icon = node.querySelector("svg")!;
    return { tone: node.getAttribute("data-tone"), ink: style.color, fill: style.backgroundColor,
      animations: icon.getAnimations().filter(a => a.playState === "running").length };
  }));
  expect(colors.map(c => c.tone)).toEqual(["info", "warn", "success", "error", "progress"]);
  expect(new Set(colors.slice(0, 4).map(c => c.fill)).size).toBe(4);
  expect(new Set(colors.slice(0, 4).map(c => c.ink)).size).toBe(4);
  expect(colors.every(c => c.fill !== "rgba(0, 0, 0, 0)" && c.animations === 0)).toBe(true);
  await expectNoHorizontalScroll(page);
  expect(await axeSerious(page)).toEqual([]);
  await panel.screenshot({ path: test.info().outputPath(`notice-tones-${colorScheme}.png`), animations: "disabled", scale: "css" });
});

test("User detail: empty sections are one line with their action, and come back as a table with a row", async ({ page, browser, baseURL }) => {
  await page.goto("/users");
  const headers = { "x-csrf-token": await csrfOf(page) };
  const tag = `${test.info().project.name.slice(0, 1)}${Date.now().toString(36)}`;
  const created = await page.request.post("/api/users", { headers, data: { name: `Detail ${tag}`, username: `detail-${tag}`, email: `detail-${tag}@example.test`, roles: ["Viewer"], password: SEED.password } });
  expect(created.ok()).toBe(true);
  const user = await created.json() as { id: string; name: string };
  const space = await page.request.post("/api/spaces", { headers, data: { code: `detail-${tag}`, name: `Detail space ${tag}` } });
  expect(space.status()).toBe(201);
  const spaceName = (await space.json() as { name: string }).name;

  await page.goto(`/users/${user.id}`);
  await expect(page.getByRole("heading", { level: 1, name: user.name })).toBeVisible();
  await settleAnimations(page);
  // Order: identity facts, the sections an admin acts on, reference, history.
  expect(await page.locator("main h2").allTextContents()).toEqual(["Details", "Roles and connected accounts", "Spaces", "Active sessions", "Trusted devices", "Effective permissions", "Recent activity"]);
  const empties = [["Spaces", "Not in any space yet."], ["Active sessions", "No active sessions."], ["Trusted devices", "No trusted devices."]] as const;
  for (const [title, says] of empties) {
    const s = section(page, title);
    await expect(s.locator("table")).toHaveCount(0);
    await expect(s).toContainText(says);
    // Announced as its heading and what is empty, nothing hidden from assistive technology.
    const tree = await s.ariaSnapshot();
    expect(tree).toContain(`heading "${title}" [level=2]`);
    expect(tree).toContain(says);
    await expect(s.locator('[aria-hidden="true"]').filter({ hasText: says })).toHaveCount(0);
    // One line at desktop width: the tray around a single header row.
    if (page.viewportSize()!.width >= 1280) expect((await s.boundingBox())!.height).toBeLessThanOrEqual(56);
  }
  expect(await axeSerious(page)).toEqual([]);
  await expectNoHorizontalScroll(page);

  // The empty Spaces line keeps its action, reached by keyboard from the page heading.
  const add = section(page, "Spaces").getByRole("button", { name: "Add to space", exact: true });
  await page.getByRole("heading", { level: 1, name: user.name }).focus();
  for (let i = 0; i < 12 && !(await add.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(add).toBeFocused();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: `Add ${user.name} to a space` });
  await dialog.getByRole("combobox", { name: /Space/ }).selectOption({ label: spaceName });
  await dialog.getByRole("checkbox", { name: "Space viewer", exact: true }).check();
  await dialog.getByRole("button", { name: "Add to space", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  // The row brings the table back in place, and focus returns to the action.
  const spaces = section(page, "Spaces").getByRole("table", { name: "Spaces" });
  await expect(spaces).toContainText(spaceName);
  await expect(spaces.getByText("Space viewer", { exact: true })).toBeVisible();
  await expect(add).toBeFocused();

  // A session: the section is the full table as soon as the user has one.
  let other: BrowserContext | undefined;
  try {
    other = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const theirs = await other.newPage();
    await signIn(theirs, `detail-${tag}`);
    await theirs.waitForURL((u) => u.pathname !== "/login");
    await page.reload();
    const sessions = section(page, "Active sessions");
    await expect(sessions.getByRole("table", { name: "Active sessions" })).toBeVisible();
    await expect(sessions.locator("tbody tr")).toHaveCount(1);
    // Ending the last session folds the section back to its line; focus lands on its heading, never the body.
    await sessions.getByRole("button", { name: /^Actions for the session on / }).click();
    await page.getByRole("menuitem", { name: "End session" }).click();
    const confirm = page.getByRole("dialog", { name: "End this session" });
    await confirm.getByRole("button", { name: "End session", exact: true }).click();
    await expect(confirm).toHaveCount(0);
    await expect(sessions.locator("table")).toHaveCount(0);
    await expect(sessions).toContainText("No active sessions.");
    await expect(page.getByRole("heading", { name: "Active sessions", level: 2 })).toBeFocused();
  } finally {
    await other?.close();
    // Leave the shared users list as it was for the specs that measure it.
    expect((await page.request.delete(`/api/users/${user.id}`, { headers })).ok()).toBe(true);
  }
});

test("User detail: the pointer to Spaces shows only to a viewer who sees the Spaces section", async ({ page, browser, baseURL }) => {
  const { admin } = await demoIds(baseURL);
  const pointer = "Roles inside a space are under Spaces above.";
  // Superadmin (space.view): Spaces is there, and so is the pointer to it.
  await page.goto(`/users/${admin}`);
  await expect(section(page, "Spaces")).toBeVisible();
  await expect(section(page, "Effective permissions").getByText(pointer, { exact: true })).toBeVisible();
  // Viewer (user.view and audit.view, no space.view): no Spaces section, so no pointer to it.
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  try {
    const viewer = await context.newPage();
    await signIn(viewer, "viewer@example.com");
    await viewer.waitForURL("/");
    await viewer.goto(`/users/${admin}`);
    await expect(section(viewer, "Effective permissions")).toBeVisible();
    await expect(viewer.getByRole("heading", { name: "Spaces", exact: true, level: 2 })).toHaveCount(0);
    await expect(viewer.getByText(pointer, { exact: true })).toHaveCount(0);
  } finally { await context.close(); }
});

test.describe("approval request", () => {
  // Read as the signed-in Superadmin (no extra sign-in against the per-username limit); the two-level case is served
  // to the page as a decider would get it.
  let request: RequestViewDto;
  test.beforeEach(async ({ page }) => {
    const list = await (await page.request.get("/api/approvals?q=Borobudur&status=pending")).json();
    request = await (await page.request.get(`/api/approval-requests/${list.items[0].id}`)).json();
  });

  for (const colorScheme of ["light", "dark"] as const) test(`two levels ${colorScheme}: what the asker and the level before said comes before the decision`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    const level = request.levels[0]!;
    // The demo request has one level; this one is at its second, after Alya Pratama approved the first with a note.
    const twoLevels: RequestViewDto = { ...request, blocked: null, canOverride: false, canCancel: false, note: "The rollout is complete. Please check before archiving.", currentLevel: 1, levels: [
      { ...level, name: "Operations", state: "done", groups: level.groups.map((g) => ({ ...g, left: 0, approvals: [{ user: { id: "00000000-0000-4000-8000-000000000001", name: "Alya Pratama" }, at: request.requestedAt, note: "No open work remains." }] })) },
      { ...level, state: "waiting" },
    ] };
    await page.goto(`/approvals/${request.id}`);
    await expect(page.getByRole("heading", { name: "Borobudur", level: 1 })).toBeVisible();
    // The page's first data is server-prefetched; a reconnect refetch (as in approval-decision.spec) brings this answer.
    await page.route(`**/api/approval-requests/${request.id}`, (route) => route.fulfill({ json: twoLevels }));
    await page.clock.setFixedTime(new Date(Date.now() + 20_000));
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(section(page, "Approval chain")).toContainText("2 levels");
    await settleAnimations(page);
    const decision = section(page, "Your decision");
    const asker = decision.getByText("“The rollout is complete. Please check before archiving.”", { exact: true });
    const before = decision.getByText("Approved by Alya Pratama · “No open work remains.”", { exact: true });
    await expect(decision.getByText("Level 1 · Operations", { exact: true })).toBeVisible();
    const note = page.getByRole("textbox", { name: "Note", exact: true });
    for (const said of [asker, before]) {
      await expect(said).toBeVisible();
      expect(await said.evaluate((el) => !!(el.compareDocumentPosition(document.querySelector("textarea")!) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
      expect((await said.boundingBox())!.y).toBeLessThan((await note.boundingBox())!.y);
    }
    // W1-9's order is unchanged: the same three sections; the chain keeps the full record.
    expect(await page.locator("h2").allTextContents()).toEqual(["Request", "Your decision", "Approval chain"]);
    await expect(section(page, "Approval chain")).toContainText("No open work remains.");
    // Statuses are a word with a mark.
    await expect(page.locator('[data-slot="page-header"]')).toContainText("Waiting");
    expect(await axeSerious(page)).toEqual([]);
  });

  test("phone facts keep each label beside its value; every fact is still there", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/approvals/${request.id}`);
    await expect(page.getByRole("heading", { name: "Borobudur", level: 1 })).toBeVisible();
    await settleAnimations(page);
    const facts = section(page, "Request").locator('[data-slot="facts"]');
    const rows = await facts.evaluate((dl) => [...dl.querySelectorAll("dt")].map((dt) => {
      const dd = dt.nextElementSibling!;
      return { label: dt.textContent, value: dd.textContent, dt: dt.getBoundingClientRect().top, dd: dd.getBoundingClientRect().top, visible: dd.getBoundingClientRect().height > 0 };
    }));
    expect(rows.map((r) => r.label)).toEqual(["Change", "Subject", "Workflow", "Picked by", "Asked by", "Asked", ...request.context.map((c) => c.label)]);
    for (const r of rows) {
      expect(r.visible, r.label!).toBe(true);
      expect(Math.abs(r.dt - r.dd), r.label!).toBeLessThanOrEqual(2);
    }
    await expectNoHorizontalScroll(page);
  });
});
