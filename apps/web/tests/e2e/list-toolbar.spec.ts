import { expect, test } from "@playwright/test";
import { AUTH_STATE } from "./global-setup";
import { csrfOf, expectNoHorizontalScroll, settleAnimations, smallTouchTargets } from "./helpers";

test.use({ storageState: AUTH_STATE, reducedMotion: "reduce" });

test("record search is visible, named, URL owned and retained through empty and failed results", async ({ page }) => {
  await page.goto("/users");
  const created = await page.request.post("/api/spaces", { headers: { "x-csrf-token": await csrfOf(page) }, data: { code: `toolbar-${test.info().project.name}`, name: "Toolbar search fixture" } });
  expect(created.status()).toBe(201);
  const space = await created.json() as { id: string };
  for (const [route, label, parameter, term] of [
    ["/users", "Search users", "q", "Admin"], ["/projects", "Search projects", "q", "Apollo"],
    ["/roles", "Search roles", "q", "Admin"], ["/permissions", "Search permissions", "q", "user"],
    ["/audit/activity", "Search by user", "user", "Super"], ["/audit/auth", "Search by user", "user", "Super"],
    ["/approvals", "Search approvals", "q", "project"], ["/workflows", "Search workflows", "q", "Review"],
    ["/integrations", "Search connectors", "q", "Example"], ["/integrations/calls", "Search calls", "q", "Example"],
    [`/spaces/${space.id}/members`, "Search members", "q", "Super"],
  ]) {
    await page.goto(route!);
    const searchOnly = ["/roles", "/workflows", "/integrations", `/spaces/${space.id}/members`].includes(route!);
    const filters = page.getByRole("button", { name: "Filters", exact: true });
    if (searchOnly) {
      await expect(page.locator('[data-slot="filter-panel-trigger"]')).toHaveCount(0);
      const surface = (await page.locator('[data-slot="filter-surface"]').boundingBox())!;
      const results = (await page.locator('[data-slot="filter-results"]').boundingBox())!;
      expect(results.width).toBeCloseTo(surface.width, 1);
    } else {
      await expect(filters).toBeVisible();
      await expect(filters.locator('[data-slot="count-badge"]')).toHaveCount(0);
    }
    const input = page.getByRole("textbox", { name: label, exact: true });
    await expect(input).toBeVisible(); await expect(input).toHaveAccessibleName(label!);
    await expect(page.locator('[data-slot="record-search"]:visible label')).toHaveText(label!);
    await expect(page.getByRole("button", { name: "Go to a page or task", exact: true })).toBeVisible();
    const request = page.waitForRequest(r => r.method() === "GET" && new URL(r.url()).pathname.startsWith("/api/") && new URL(r.url()).searchParams.get(parameter!) === term);
    await input.fill(term!); await request;
    await expect.poll(() => new URL(page.url()).searchParams.get(parameter!)).toBe(term);
    if (searchOnly) {
      await expect(page.locator('[data-slot="filter-panel-trigger"]')).toHaveCount(0);
      await expect(page.locator('[data-slot="filter-active-summary"]')).toBeVisible();
    } else {
      await expect(page.getByRole("button", { name: "Filters, 1 applied", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Filters, 1 applied", exact: true }).locator('[data-slot="count-badge"]')).toHaveText("1");
    }
    await expectNoHorizontalScroll(page);
  }
  await page.goto("/users");
  const search = page.getByRole("textbox", { name: "Search users", exact: true });
  await search.fill("No matching user xyz");
  await expect(page.getByText("No users match", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Clear all", exact: true }).click();
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
  await expect(page.getByRole("button", { name: "Filters", exact: true }).locator('[data-slot="count-badge"]')).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Admin User", exact: true })).toBeVisible();
  await page.route("**/api/users?**", r => r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "internal", message: "Try again." } }) }));
  await search.fill("Failed query");
  await expect(page.getByRole("button", { name: "Try again", exact: true })).toBeVisible();
  await expect(search).toBeVisible();
  await expect(page.getByRole("button", { name: "Filters, 1 applied", exact: true })).toBeVisible();
  await expect(search).toBeFocused();
});

test("resting actions, phone refresh and selection preserve the base geometry", async ({ page, isMobile }) => {
  await page.goto("/users");
  const table = page.getByRole("table", { name: "Users", exact: true });
  const first = table.locator("tbody tr").first();
  const row = await first.boundingBox();
  await page.mouse.move(1, 1);
  const action = first.getByRole("button", { name: /^Actions for / });
  await expect(action).toBeVisible();
  expect(await action.evaluate(e => {
    for (let node: Element | null = e; node; node = node.parentElement) if (getComputedStyle(node).opacity === "0") return false;
    return true;
  })).toBe(true);
  // The role and status badges are each 20 px, so the phone row is 4 px shorter.
  expect(row!.height).toBe(isMobile ? 127 : 52);
  if (isMobile) {
    expect(row!.y).toBeLessThanOrEqual(453);
    expect(await page.locator('[data-shell-header]').evaluate(e => e.getBoundingClientRect().height)).toBeLessThanOrEqual(57);
    await expect(page.locator('[data-slot="toolbar"]').getByRole("button", { name: "Refresh now" })).toBeVisible();
    await expect(page.locator('[data-shell-header]').getByRole("button", { name: "Refresh now" })).toBeHidden();
    expect(await smallTouchTargets(page)).toEqual([]);
    expect(await table.locator("tbody tr").evaluateAll(nodes => nodes.filter(e => e.getBoundingClientRect().bottom <= innerHeight).length)).toBeGreaterThanOrEqual(2);
  } else expect(await table.locator("thead").evaluate(e => e.getBoundingClientRect().top)).toBeLessThanOrEqual(228);
  const checkbox = table.getByRole("checkbox", { name: "Select Admin User", exact: true });
  if (isMobile) await checkbox.locator("..").tap(); else await checkbox.check();
  expect((await first.boundingBox())!.y).toBe(row!.y);
  await page.getByRole("button", { name: "Clear selection", exact: true }).click();
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
});

test("threefold bulk labels collapse at every width without overlap, scroll or unreachable actions", async ({ page, isMobile }, info) => {
  for (const density of ["comfortable", "compact"]) for (const width of isMobile ? [390] : info.project.name === "desktop" ? [1440, 1024] : [834]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.goto("/users");
    await page.locator("html").evaluate((e, value) => { e.dataset.density = value; }, density);
    const table = page.getByRole("table", { name: "Users", exact: true });
    const first = table.locator("tbody tr").first();
    const top = (await first.boundingBox())!.y;
    const checkbox = table.getByRole("checkbox", { name: "Select Admin User", exact: true });
    if (isMobile) await checkbox.locator("..").tap(); else await checkbox.check();
    // Exercise actual rendered label widths, including the offscreen measuring row.
    await expect(page.locator('[data-slot="bulk-action-options"] button')).toHaveCount(4);
    await page.locator('[data-slot="bulk-action-options"] button').evaluateAll(buttons => {
      for (const button of buttons) for (const node of button.childNodes) if (node.nodeType === Node.TEXT_NODE) node.textContent = Array(3).fill(node.textContent).join(" ");
    });
    const bulk = page.getByRole("region", { name: "Bulk actions", exact: true });
    const more = bulk.getByRole("button", { name: "More bulk actions", exact: true });
    await expect(more).toBeVisible();
    expect((await first.boundingBox())!.y).toBe(top);
    await expectNoHorizontalScroll(page);
    const controls = await bulk.locator('button:visible, label').evaluateAll(elements => elements.map(e => {
      const { x, y, width, height } = e.getBoundingClientRect(); return { x, y, width, height };
    }));
    for (let i = 0; i < controls.length; i++) for (let j = i + 1; j < controls.length; j++) {
      const a = controls[i]!, b = controls[j]!;
      expect(Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 1 && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 1).toBe(false);
    }
    if (process.env.W1_EVIDENCE_DIR) await page.screenshot({ path: `${process.env.W1_EVIDENCE_DIR}/long-bulk-${width}.png`, scale: "css" });
    for (const [label, title] of [["Activate", "Activate 1 user"], ["Deactivate", "Deactivate 1 user"], ["Assign role", "Assign role to 1 user"], ["Delete", "Delete 1 user"]]) {
      if (isMobile) await more.tap(); else { await more.focus(); await page.keyboard.press("Enter"); }
      await page.getByRole("menuitem").locator("span span").evaluateAll(nodes => {
        for (const node of nodes) node.textContent = Array(3).fill(node.textContent).join(" ");
      });
      const item = page.getByRole("menuitem").nth(["Activate", "Deactivate", "Assign role", "Delete"].indexOf(label!));
      await expect(item).toBeVisible();
      await settleAnimations(page);
      await expectNoHorizontalScroll(page);
      if (label === "Activate" && process.env.W1_EVIDENCE_DIR) await page.screenshot({ path: `${process.env.W1_EVIDENCE_DIR}/long-bulk-menu-${width}.png`, scale: "css" });
      if (isMobile) await item.tap(); else { await item.focus(); await page.keyboard.press("Enter"); }
      const dialog = page.getByRole("dialog", { name: title, exact: true });
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(more).toBeFocused();
    }
  }
});
