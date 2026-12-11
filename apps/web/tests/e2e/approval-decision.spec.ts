import { expect, type BrowserContext, type Locator, type Page, test } from "@playwright/test";
import type { RequestViewDto } from "@starterkit/shared/contracts/approvals";
import { NOTE_MAX } from "@starterkit/shared/workflows";
import { AUTH_STATE } from "./global-setup";
import { axeSerious, csrfOf, expectNoHorizontalScroll, settleAnimations, signIn, smallTouchTargets } from "./helpers";

test.use({ storageState: AUTH_STATE, reducedMotion: "reduce" });
let cookies: Awaited<ReturnType<BrowserContext["cookies"]>>;
let request: RequestViewDto;
test.beforeAll(async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await signIn(page, "admin");
  await page.waitForURL("/");
  const list = await (await page.request.get("/api/approvals?q=Borobudur&status=pending")).json();
  expect(list.items).toHaveLength(1);
  request = await (await page.request.get(`/api/approval-requests/${list.items[0].id}`)).json();
  expect(request.blocked).toBeNull();
  cookies = await context.cookies();
  await context.close();
});
test.beforeEach(async ({ page, context }, testInfo) => {
  await context.addCookies(cookies);
  if (testInfo.project.name === "tablet") await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto(`/approvals/${request.id}`);
  await expect(page.getByRole("heading", { name: "Borobudur", level: 1 })).toBeVisible();
  await settleAnimations(page);
});
const panel = (page: Page, title: string) => page.getByRole("heading", { name: title, exact: true, level: 2 }).locator("xpath=ancestor::section[1]");
const scroll = (page: Page) => page.evaluate(() => ({ x: scrollX, y: scrollY }));
async function unobscured(control: Locator) {
  expect(await control.evaluate(el => {
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= innerHeight && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  })).toBe(true);
}

for (const colorScheme of ["light", "dark"] as const) test(`populated ${colorScheme}: facts before decision before chain; keyboard and touch targets`, async ({ page }, testInfo) => {
  await page.emulateMedia({ colorScheme });
  const facts = panel(page, "Request"), decision = panel(page, "Your decision"), chain = panel(page, "Approval chain");
  await expect(facts).toContainText("Archive a project");
  await expect(facts).toContainText("Super Admin");
  await expect(facts).toContainText("Age in days");
  expect(await page.locator("h2").allTextContents()).toEqual(["Request", "Your decision", "Approval chain"]);
  await expect(facts.locator("[tabindex], a, button, input")).toHaveCount(0);
  expect(await facts.evaluate((el) => !!(el.compareDocumentPosition(document.querySelector("textarea")!) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  const f = (await facts.boundingBox())!, d = (await decision.boundingBox())!, c = (await chain.boundingBox())!;
  if (page.viewportSize()!.width < 1280) {
    expect(f.y + f.height).toBeLessThanOrEqual(d.y);
    expect(d.y + d.height).toBeLessThanOrEqual(c.y);
    await expect(facts).toContainText("Current step: 1 of 1 · Review");
  } else { expect(f.x).toBeGreaterThan(d.x); expect(f.y).toBe(d.y); }
  const note = page.getByRole("textbox", { name: "Note", exact: true });
  await note.focus();
  await note.fill("Checked the requester and every rule input.");
  await page.keyboard.press("Tab");
  const approve = page.getByRole("button", { name: "Approve", exact: true });
  await expect(approve).toBeFocused();
  await unobscured(approve);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Reject", exact: true })).toBeFocused();
  await expectNoHorizontalScroll(page);
  expect(await axeSerious(page)).toEqual([]);
  if (testInfo.project.use.hasTouch) expect(await smallTouchTargets(page)).toEqual([]);
});

for (const failure of ["network", "conflict", "validation"] as const) test(`${failure}: failed submit keeps note and focus and brings its alert into view; retry stays at the controls`, async ({ page }, testInfo) => {
  const note = page.getByRole("textbox", { name: "Note", exact: true });
  const text = failure === "validation" ? "x".repeat(NOTE_MAX + 1) : "Checked all material inputs. Keep this note.";
  await note.fill(text);
  let attempts = 0;
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  const url = `**/api/approval-requests/${request.id}/approve`;
  await page.route(url, async route => {
    attempts++;
    await held;
    if (failure === "validation") return route.continue(); // real BFF/API validation
    if (failure === "network") return route.abort("failed");
    return route.fulfill({ status: 409, json: { error: { code: "invalid_state", message: "This request changed. Review it and try again." } } });
  });
  const approve = page.getByRole("button", { name: "Approve", exact: true });
  await approve.scrollIntoViewIfNeeded();
  await approve.focus();
  const before = await scroll(page);
  if (testInfo.project.use.hasTouch) await approve.tap(); else await page.keyboard.press("Enter");
  await expect(approve).toHaveAttribute("aria-busy", "true");
  await expect(approve).toBeFocused();
  const reject = page.getByRole("button", { name: "Reject", exact: true });
  // Pending aria-disabled actions match Button's native disabled opacity without dropping focus.
  for (const button of [approve, reject]) {
    await expect(button).toHaveAttribute("aria-disabled", "true");
    await expect(button).toHaveCSS("opacity", "0.4");
  }
  // Native dispatch exercises the busy guard without Playwright refusing an aria-disabled control.
  await approve.evaluate(el => (el as HTMLButtonElement).click());
  await reject.evaluate(el => (el as HTMLButtonElement).click());
  expect(attempts).toBe(1);
  release();
  const alert = panel(page, "Your decision").getByRole("alert");
  await expect(alert).toBeVisible();
  await expect(note).toHaveValue(text);
  await expect(approve).toBeFocused();
  await expect(approve).toHaveCSS("opacity", "1");
  await expect(reject).toHaveCSS("opacity", "1");
  // The user's place is kept: never scrolled back up, the button still in view; the page moved down only if the alert
  // needed it (W2-9 P8: W1-9 kept the scroll fixed, which could leave the alert below the fold).
  const after = await scroll(page);
  expect(after.x).toBe(before.x);
  expect(after.y).toBeGreaterThanOrEqual(before.y);
  await unobscured(approve);
  await expect(alert).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: testInfo.outputPath(`failed-${failure}.png`), animations: "disabled", scale: "css" });
  if (failure !== "validation") {
    // A second failure exercises recovery without deciding the shared demo request.
    await page.keyboard.press("Enter");
    await expect.poll(() => attempts).toBe(2);
    await expect(alert).toBeVisible();
    await expect(note).toHaveValue(text);
    expect(await scroll(page)).toEqual(after);
    await expect(alert).toBeInViewport({ ratio: 1 });
  }
});

/**
 * W2-9 P8 (WCAG 3.3.1, 4.1.3): with Approve ending 5 px above the bottom edge (or as near as the page scrolls), a failed
 * submit's alert (12 px under the buttons) started below the fold while focus stayed on Approve. Now it comes fully into view, the page scrolled down
 * only by what it needs; the note and focus stay.
 */
for (const [width, height] of [[390, 900], [390, 844], [360, 740], [1024, 768]] as const) for (const failure of ["network", "conflict", "validation"] as const) {
  test(`${failure} at ${width} × ${height} with Approve at the bottom edge: the alert comes fully into view`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "sizes are set here; the desktop project runs them");
    await page.setViewportSize({ width, height });
    const note = page.getByRole("textbox", { name: "Note", exact: true });
    const text = failure === "validation" ? "x".repeat(NOTE_MAX + 1) : "Checked all material inputs. Keep this note.";
    await note.fill(text);
    await page.route(`**/api/approval-requests/${request.id}/approve`, (route) => failure === "validation" ? route.continue()
      : failure === "network" ? route.abort("failed") : route.fulfill({ status: 409, json: { error: { code: "invalid_state", message: "This request changed. Review it and try again." } } }));
    const approve = page.getByRole("button", { name: "Approve", exact: true });
    await approve.focus();
    await approve.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().bottom - (innerHeight - 5)));
    // 5 px from the edge, or as near as the page scrolls (1024 × 768 ends 43 px short)
    expect(await approve.evaluate((el) => innerHeight - el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(48);
    const before = await scroll(page);
    await page.keyboard.press("Enter");
    const alert = panel(page, "Your decision").getByRole("alert");
    await expect(alert).toBeVisible();
    await expect(alert).toBeInViewport({ ratio: 1 });
    await expect(approve).toBeFocused();
    await expect(note).toHaveValue(text);
    const after = await scroll(page);
    expect(after.y, "scrolled down, never back up").toBeGreaterThanOrEqual(before.y);
    expect(after.y - before.y, "only as far as the alert needs").toBeLessThanOrEqual(100);
    await unobscured(approve);
  });
}

test("long rule list stays readable before reachable controls, including a reduced phone viewport", async ({ page }, testInfo) => {
  const context = Array.from({ length: 50 }, (_, i) => ({ label: `Rule input ${i + 1}`, value: `Material value ${i + 1}: ${"review this value ".repeat(4)}` }));
  await page.route(`**/api/approval-requests/${request.id}`, route => route.fulfill({ json: { ...request, context } }));
  // A stale query reconnect uses the normal query refetch path, with only its answer controlled for this edge case.
  await page.clock.setFixedTime(new Date(Date.now() + 20_000));
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(panel(page, "Request")).toContainText("Material value 50");
  const last = page.getByText(context[49]!.value, { exact: true });
  const note = page.getByRole("textbox", { name: "Note", exact: true });
  expect(await last.evaluate(el => !!(el.compareDocumentPosition(document.querySelector("textarea")!) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  if (page.viewportSize()!.width < 1280) expect((await last.boundingBox())!.y).toBeLessThan((await note.boundingBox())!.y);
  if (testInfo.project.use.isMobile) await page.setViewportSize({ width: 390, height: 400 }); // keyboard-sized viewport proxy
  await note.focus();
  await note.fill("All fifty inputs reviewed.");
  await page.keyboard.press("Tab");
  const approve = page.getByRole("button", { name: "Approve", exact: true });
  await expect(approve).toBeFocused();
  await unobscured(approve);
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: testInfo.outputPath("long-inputs-controls.png"), animations: "disabled", scale: "css" });
});

for (const returnToNote of [false, true]) test(`completed decision focuses its visible heading; focus was ${returnToNote ? "in note" : "on submit"}`, async ({ page }) => {
  // Controlled completion leaves the shared waiting demo available to every project.
  await page.route(`**/api/approval-requests/${request.id}`, route => route.fulfill({ json: { ...request, status: "approved" } }));
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route(`**/api/approval-requests/${request.id}/approve`, async route => {
    await held;
    await route.fulfill({ json: { status: "approved" } });
  });
  const note = page.getByRole("textbox", { name: "Note", exact: true });
  await note.fill("Ready to approve.");
  const approve = page.getByRole("button", { name: "Approve", exact: true });
  await approve.focus();
  await page.keyboard.press("Enter");
  await expect(approve).toHaveAttribute("aria-busy", "true");
  if (returnToNote) await note.focus();
  release();
  const heading = page.getByRole("heading", { name: "Borobudur", level: 1 });
  await expect(heading).toBeFocused();
  await expect(note).toHaveCount(0);
  await unobscured(heading);
});

test("a current approver opens the waiting demo request from the notification bell", async ({ page }) => {
  await page.goto("/");
  const bell = page.locator('[data-slot="notification-bell"]');
  await bell.click();
  const panel = page.getByRole("dialog", { name: "Notifications", exact: true });
  const item = panel.getByRole("listitem").filter({ hasText: "Borobudur" });
  await expect(item).toHaveCount(1, { timeout: 30_000 });
  await item.getByRole("button", { name: "Open: Approval requested", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/approvals/${request.id}$`));
  await expect(page.getByRole("heading", { name: /Borobudur/ }).first()).toBeVisible();
});

test("a newly granted approver receives a live item and loses it when the grant is removed", async ({ browser, baseURL, page }) => {
  const root = await browser.newContext({ baseURL, storageState: AUTH_STATE });
  const admin = await root.newPage();
  try {
    await page.context().clearCookies();
    await signIn(page, "viewer");
    await page.waitForURL("/");
    const profile = await (await page.request.get("/api/me")).json();
    const headers = { "x-csrf-token": await csrfOf(admin) };
    const setRoles = (roles: string[]) => admin.request.patch(`/api/users/${profile.id}`, { headers, data: { roles } });
    await page.locator('[data-slot="notification-bell"]').click();
    const item = page.getByRole("dialog", { name: "Notifications", exact: true }).getByRole("listitem").filter({ hasText: "Borobudur" });
    await expect(item).toHaveCount(0);
    try {
      expect((await setRoles([...profile.roles, "Approver"])).ok()).toBe(true);
      await expect(item).toHaveCount(1);
      expect((await page.request.get(`/api/approval-requests/${request.id}`)).ok()).toBe(true);
    } finally {
      expect((await setRoles(profile.roles)).ok()).toBe(true);
    }
    await expect(item).toHaveCount(0);
    expect((await page.request.get(`/api/approval-requests/${request.id}`)).status()).toBe(404);
  } finally { await root.close(); }
});
