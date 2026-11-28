import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE, SCRATCH } from "./global-setup";
import { csrfOf, settleAnimations, signIn } from "./helpers";
import { audit, evidence, notBody, reflow, tab, targets } from "./wave1-a11y-measure";

test.use({ storageState: AUTH_STATE, reducedMotion: "reduce", actionTimeout: 10_000 });
test.setTimeout(120_000);
const ADMIN = path.join(SCRATCH, "w27-admin.json");
const waveControls = 'button[aria-label^="Actions for"], [data-slot="bulk-actions"] button, [data-slot="record-search"] input, button[aria-label^="Filters"], button[aria-label="Go to a page or task"]';
const waitingLinks = 'a[href="/approvals?mine=1"], a[href="/approvals"], button[aria-label^="Filters"]';

function sql(statement: string) {
  if (!URL.parse(process.env.E2E_DB ?? "")?.pathname.endsWith("_e2e")) throw new Error("W2-7 SQL requires the isolated E2E database");
  execFileSync("bun", ["-e", "const db = new Bun.SQL(process.env.E2E_DB); await db.unsafe(process.env.W27_SQL); await db.close();"], { env: { ...process.env, W27_SQL: statement } });
}
const clean = () => sql("delete from approval_requests where subject_id like 'w27-%'");
function capped() {
  clean();
  sql(`insert into approval_requests (id,module,kind,subject_id,label,requested_by,requested_at,workflow_name,rule_name,chain)
    select gen_random_uuid(),'projects','archive','w27-' || i,'W27 older ' || i,s.id,timestamptz '2020-01-01' + i * interval '1 second','Fixture','Otherwise',
    jsonb_build_array(jsonb_build_object('name','','groups',jsonb_build_array(jsonb_build_object('roles','[]'::jsonb,'users',jsonb_build_array(s.id),'need',jsonb_build_object('kind','any')))))
    from generate_series(1,501) i, (select id from users where username='superadmin') s`);
}

test.beforeAll(async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: existsSync(ADMIN) ? ADMIN : { cookies: [], origins: [] } });
  try {
    if ((await context.request.get("/api/me")).ok()) return;
    const page = await context.newPage();
    await signIn(page, "admin");
    await page.waitForURL("/");
    await context.storageState({ path: ADMIN });
  } finally { await context.close(); }
});

for (const colorScheme of ["light", "dark"] as const) test.describe(colorScheme, () => {
  test.use({ colorScheme });

  test("Users: resting, search, filters, bulk, pending and failed results", async ({ page, isMobile }) => {
    await page.goto("/users");
    await expect(page.getByRole("link", { name: "Admin User", exact: true })).toBeVisible();
    await expect(page.locator('[data-slot="page-scope"]')).toHaveText("Organization-wide");
    await audit(page, "users-resting");
    await targets(page, page.locator(waveControls), "users-resting", isMobile);
    await reflow(page, "users-resting");
    const search = page.getByRole("textbox", { name: "Search users", exact: true });
    await search.fill("Admin");
    await expect(page).toHaveURL(/q=Admin/);
    await expect(page.getByRole("button", { name: "Filters, 1 applied", exact: true })).toBeVisible();
    await audit(page, "users-search");
    await reflow(page, "users-search");
    await page.getByRole("button", { name: "Filters, 1 applied", exact: true }).click();
    await expect(page.getByRole("checkbox", { name: "Active", exact: true })).toBeVisible();
    await page.getByRole("checkbox", { name: "Active", exact: true }).check();
    await page.waitForLoadState("networkidle");
    await audit(page, "users-filters");
    await reflow(page, "users-filters");
    // A fresh document closes the filter surface without relying on different drawer/rail close affordances.
    await page.goto("/users");
    await page.waitForLoadState("networkidle");
    await page.getByRole("checkbox", { name: "Select Admin User", exact: true }).focus();
    await page.keyboard.press("Space");
    const bulk = page.getByRole("region", { name: "Bulk actions", exact: true });
    await expect(bulk).toBeVisible();
    await audit(page, "users-bulk");
    await targets(page, bulk.locator("button"), "users-bulk", isMobile);
    await reflow(page, "users-bulk");
    await bulk.getByRole("button", { name: "Clear selection", exact: true }).click();
    await notBody(page);
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/api/users?**", async route => { await held; await route.fulfill({ status: 500, json: { error: { code: "internal", message: "W27 controlled read failure" } } }); });
    try {
      await search.fill("Held result");
      await expect(page.getByRole("table", { name: "Users", exact: true })).toHaveAttribute("aria-busy", "true");
      await audit(page, "users-pending");
      await reflow(page, "users-pending");
    } finally { release(); }
    await expect(page.getByRole("button", { name: "Try again", exact: true })).toBeVisible();
    await audit(page, "users-error");
    await targets(page, page.locator(waveControls), "users-error", isMobile);
    await reflow(page, "users-error");
  });

  test("palette pages/actions, navigation arrival, scope and phone drawer", async ({ page, isMobile }) => {
    await page.goto("/users");
    await settleAnimations(page);
    const trigger = page.locator("[data-shell-header]").getByRole("button", { name: "Go to a page or task", exact: true });
    await trigger.click();
    const palette = page.getByRole("dialog", { name: "Go to a page or task", exact: true });
    const input = palette.getByRole("combobox");
    await expect(input).toBeFocused();
    await audit(page, "palette-pages");
    await targets(page, palette.getByRole("option"), "palette-pages", isMobile);
    await reflow(page, "palette-pages");
    await input.fill("Create user");
    await audit(page, "palette-actions");
    await targets(page, palette.getByRole("option"), "palette-actions", isMobile);
    await reflow(page, "palette-actions");
    await input.fill("Projects");
    await input.press("ArrowDown");
    await expect(input).toBeFocused();
    const active = await input.getAttribute("aria-activedescendant");
    expect(active).toBeTruthy();
    await expect(page.locator(`[id="${active}"]`)).toBeInViewport();
    await input.press("ArrowUp");
    await input.press("Enter");
    await expect(page.getByRole("heading", { level: 1, name: "Projects", exact: true })).toBeFocused();
    await audit(page, "palette-arrival");
    await reflow(page, "palette-arrival");
    await trigger.click();
    await input.fill("Create user");
    await input.press("Enter");
    await expect(page.getByRole("heading", { level: 1, name: "New user", exact: true })).toBeFocused();
    await notBody(page);
    const crumb = page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Users", exact: true });
    await crumb.focus(); await crumb.press("Enter");
    await expect(page.getByRole("heading", { level: 1, name: "Users", exact: true })).toBeFocused();
    await audit(page, "breadcrumb-arrival");
    await page.goBack();
    await expect(page.getByRole("heading", { level: 1, name: "New user", exact: true })).toBeVisible();
    await settleAnimations(page);
    await notBody(page, "back-arrival");
    await audit(page, "back-arrival");
    await reflow(page, "back-arrival");
    if (isMobile) {
      await page.getByRole("button", { name: "Open navigation" }).click();
      const drawer = page.getByRole("dialog", { name: "Navigation", exact: true });
      await audit(page, "phone-drawer");
      await targets(page, drawer.getByRole("button", { name: "Go to a page or task", exact: true })
        .or(drawer.getByRole("link", { name: "Waiting for me", exact: true })), "phone-drawer", true);
      await reflow(page, "phone-drawer");
      await drawer.getByRole("link", { name: "Users", exact: true }).press("Enter");
    } else {
      await page.getByRole("navigation", { name: "Menu", exact: true }).getByRole("link", { name: "Users", exact: true }).press("Enter");
    }
    const users = page.getByRole("heading", { level: 1, name: "Users", exact: true });
    await expect(users).toBeVisible();
    try { await expect(users).toBeFocused({ timeout: 1000 }); }
    catch { await evidence(page, "sidebar-arrival", "arrival-focus", [await page.locator(":focus").ariaSnapshot()]); }
    await audit(page, "sidebar-arrival");
  });

  test("bulk confirmation: pending and failed submit, then cancel", async ({ page, isMobile }) => {
    await page.goto("/users");
    await page.waitForLoadState("networkidle");
    await page.getByRole("checkbox", { name: "Select Admin User", exact: true }).focus();
    await page.keyboard.press("Space");
    const bulk = page.getByRole("region", { name: "Bulk actions", exact: true });
    await expect(bulk).toBeVisible();
    await settleAnimations(page);
    const more = bulk.getByRole("button", { name: "More bulk actions", exact: true });
    if (await more.isVisible()) {
      await more.click();
      await audit(page, "bulk-menu");
      await targets(page, page.getByRole("menuitem"), "bulk-menu", isMobile);
      await page.getByRole("menuitem", { name: "Deactivate", exact: true }).click();
    } else await bulk.getByRole("button", { name: "Deactivate", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Deactivate 1 user", exact: true });
    await audit(page, "bulk-confirmation");
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/api/users/bulk", async route => { await held; await route.fulfill({ status: 500, json: { error: { code: "internal", message: "W27 controlled bulk failure" } } }); });
    await dialog.getByRole("button", { name: "Deactivate users", exact: true }).click();
    try {
      await expect(dialog.locator('[aria-busy="true"]')).toBeVisible();
      await notBody(page, "bulk-submit-pending");
      await audit(page, "bulk-submit-pending");
      await reflow(page, "bulk-submit-pending");
    } finally { release(); }
    await expect(dialog.getByRole("alert")).toBeVisible();
    await notBody(page, "bulk-submit-error");
    await audit(page, "bulk-submit-error");
    await targets(page, dialog.getByRole("button"), "bulk-submit-error", isMobile);
    await reflow(page, "bulk-submit-error");
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await notBody(page, "bulk-cancel");
  });

  test("space scope is exposed with its full name", async ({ page, isMobile }, info) => {
    await page.goto("/users");
    const code = `w27-${info.project.name}-${colorScheme}`;
    const name = "W27 Operations and collaboration across departments";
    sql(`delete from spaces where code='${code}'`);
    const created = await page.request.post("/api/spaces", { headers: { "x-csrf-token": await csrfOf(page) }, data: { code, name } });
    expect(created.status()).toBe(201);
    const { id } = await created.json();
    try {
      await page.goto(`/spaces/${id}/members`);
      const scope = page.locator('[data-slot="page-scope"]');
      await expect(scope).toHaveText(`Space: ${name}`);
      expect(await scope.ariaSnapshot()).toContain(name);
      await audit(page, "space-scope");
      await targets(page, page.getByRole("button", { name: "Go to a page or task", exact: true }), "space-palette-trigger", isMobile);
      await reflow(page, "space-scope");
    } finally { sql(`delete from spaces where code='${code}'`); }
  });

  for (const state of ["empty", "one", "incomplete"] as const) test(`Home and queue: ${state}`, async ({ page, context, isMobile }) => {
    clean();
    if (state !== "empty") await context.addCookies(JSON.parse(readFileSync(ADMIN, "utf8")).cookies);
    if (state === "incomplete") capped();
    try {
      for (const route of ["/", "/approvals?mine=1"]) {
        await page.goto(route);
        await expect(page.locator("h1")).toBeVisible();
        const copy = state === "empty" ? "Nothing waits for your decision" : state === "incomplete" ? "More requests may be waiting for you." : "Borobudur";
        await expect(page.getByText(copy, { exact: false }).first()).toBeVisible();
        await audit(page, `${route === "/" ? "home" : "queue"}-${state}`);
        await targets(page, page.locator(waitingLinks), `waiting-${state}-${route === "/" ? "home" : "queue"}`, isMobile);
        await reflow(page, `${route === "/" ? "home" : "queue"}-${state}`);
      }
    } finally { clean(); }
  });

  test("request: reading/focus order and failed submit at 390, 1024 and 1440", async ({ page, context, isMobile }, info) => {
    await context.addCookies(JSON.parse(readFileSync(ADMIN, "utf8")).cookies);
    const width = info.project.name === "tablet" ? 1024 : info.project.name === "mobile" ? 390 : 1440;
    await page.setViewportSize({ width, height: 900 });
    const response = await page.request.get("/api/approvals?q=Borobudur&status=pending");
    const data = await response.json();
    expect(data.items).toHaveLength(1);
    await page.goto(`/approvals/${data.items[0].id}`);
    await expect(page.getByRole("heading", { level: 1, name: "Borobudur", exact: true })).toBeVisible();
    await page.waitForLoadState("networkidle");
    const note = page.getByRole("textbox", { name: "Note", exact: true });
    await note.fill("Checked the facts; preserve this note after failure.");
    await audit(page, "request-before");
    const decision = page.locator("section").filter({ has: page.getByRole("heading", { level: 2, name: "Your decision", exact: true }) });
    await targets(page, decision.locator("button"), "decision-before", isMobile);
    await reflow(page, "request-before");
    // The accessibility tree is the reading-order proxy; spoken output is explicitly NOT VERIFIED.
    const reading = await page.locator("#content").ariaSnapshot();
    expect(reading.indexOf('heading "Request"')).toBeLessThan(reading.indexOf('heading "Your decision"'));
    expect(reading.indexOf('heading "Your decision"')).toBeLessThan(reading.indexOf('heading "Approval chain"'));
    const visual = await page.locator("h2").evaluateAll(nodes => nodes.map(el => ({ text: el.textContent, y: el.getBoundingClientRect().y })));
    if (width < 1280) expect(visual.map(v => v.y)).toEqual(visual.map(v => v.y).sort((a, b) => a - b));
    await test.info().attach("request-reading-order", { body: JSON.stringify({ width, reading, visual }, null, 2), contentType: "application/json" });
    await note.focus();
    await tab(page);
    const approve = page.getByRole("button", { name: "Approve", exact: true });
    await expect(approve).toBeFocused();
    await tab(page);
    await expect(page.getByRole("button", { name: "Reject", exact: true })).toBeFocused();
    await tab(page, true);
    await page.route(`**/api/approval-requests/${data.items[0].id}/approve`, route => route.fulfill({ status: 409, json: { error: { code: "invalid_state", message: "This request changed. Review it and try again." } } }));
    await page.keyboard.press("Enter");
    await expect(decision.getByRole("alert")).toBeVisible();
    await expect(approve).toBeFocused();
    await expect(note).toHaveValue("Checked the facts; preserve this note after failure.");
    await audit(page, "request-failed");
    await targets(page, decision.locator("button"), "decision-failed", isMobile);
    await reflow(page, "request-failed");
  });
});

test("reduced motion: shell and palette have no spatial animation", async ({ page }) => {
  await page.addInitScript(() => {
    const violations: string[] = [];
    Object.assign(window, { w27Motion: violations });
    const sample = () => {
      for (const a of document.getAnimations()) {
        if (a.playState !== "running" || !(a.effect instanceof KeyframeEffect)) continue;
        const frames = a.effect.getKeyframes();
        for (const key of ["transform", "translate", "scale", "rotate", "strokeDashoffset", "backgroundPosition"]) {
          const values = frames.map(f => {
            const value = String(f[key] ?? "none");
            if (key === "transform") return [...new DOMMatrix(value === "none" ? undefined : value).toFloat64Array()].map(n => Math.round(n * 10000) / 10000).join(",");
            return value;
          });
          if (new Set(values).size > 1) violations.push(`${key}: ${values.join(" -> ")}`);
        }
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await page.goto("/users");
  await settleAnimations(page);
  await page.getByRole("button", { name: "Go to a page or task", exact: true }).click();
  await settleAnimations(page);
  await page.getByRole("combobox").fill("Projects");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Projects", exact: true, level: 1 })).toBeFocused();
  await settleAnimations(page);
  await evidence(page, "shell-palette", "reduced-motion", await page.evaluate(() => [...new Set((window as unknown as { w27Motion: string[] }).w27Motion)]));
});
