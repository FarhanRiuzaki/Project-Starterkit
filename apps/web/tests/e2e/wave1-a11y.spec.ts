import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE, SCRATCH } from "./global-setup";
import { csrfOf, settleAnimations, signIn } from "./helpers";
import { audit, evidence, keyboardSweep, notBody, paletteReference, reflow, tab, targets } from "./wave1-a11y-measure";
import { cleanCapped as clean, seedCapped as capped, fixtureSql as sql } from "./wave1-a11y-fixture";
import { defects, expectedDefect, reconcile } from "./wave1-a11y-ledger";

test.use({ storageState: AUTH_STATE, reducedMotion: "reduce", actionTimeout: 10_000 });
test.setTimeout(120_000);
const ADMIN = path.join(SCRATCH, "w27-admin.json");
const waveControls = 'button[aria-label^="Actions for"], [data-slot="bulk-actions"] button, [data-slot="record-search"] input, button[aria-label^="Filters"], button[aria-label="Go to a page or task"]';
const waitingLinks = 'a[href="/approvals?mine=1"], a[href="/approvals"], button[aria-label^="Filters"]';

test.beforeAll(async ({ browser, baseURL }) => {
  clean(); // N3: recover a killed previous run; finally below handles normal failures.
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
  const full = colorScheme === "light";

  test("Users: resting, search, filters, bulk, pending and failed results", async ({ page, isMobile }, info) => {
    test.skip(info.project.name === "tablet", "Tablet has dedicated bulk, footer and request coverage");
    // Stable real fixture text: RelativeTime must not change glyphs midway through axe's contrast sampling.
    sql("update users set last_login_at=timestamptz '2020-01-01' where username='admin'");
    await page.goto("/users");
    await expect(page.getByRole("link", { name: "Admin User", exact: true })).toBeVisible();
    await expect(page.locator('[data-slot="page-scope"]')).toHaveText("Organization-wide");
    await audit(page, "users-resting", full);
    if (full) await targets(page, page.locator(waveControls), "users-resting", isMobile);
    const search = page.getByRole("textbox", { name: "Search users", exact: true });
    await search.fill("Admin");
    await expect(page).toHaveURL(/q=Admin/);
    await expect(page.getByRole("button", { name: "Filters, 1 applied", exact: true })).toBeVisible();
    await audit(page, "users-search");
    await page.getByRole("button", { name: "Filters, 1 applied", exact: true }).click();
    await expect(page.getByRole("checkbox", { name: "Active", exact: true })).toBeVisible();
    await page.getByRole("checkbox", { name: "Active", exact: true }).check();
    await page.waitForLoadState("networkidle");
    await audit(page, "users-filters", full);
    // A fresh document closes the filter surface without relying on different drawer/rail close affordances.
    await page.goto("/users");
    await page.waitForLoadState("networkidle");
    await page.getByRole("checkbox", { name: "Select Admin User", exact: true }).focus();
    await page.keyboard.press("Space");
    const bulk = page.getByRole("region", { name: "Bulk actions", exact: true });
    await expect(bulk).toBeVisible();
    await audit(page, "users-bulk", full);
    if (full) await targets(page, bulk.locator("button"), "users-bulk", isMobile);
    // Gate 6: WebKit pointer clicks do not focus buttons; test the ruled keyboard path.
    await bulk.getByRole("button", { name: "Clear selection", exact: true }).press("Enter");
    if (full) await expect(page.locator('table input[type="checkbox"]:focus')).toBeVisible();
    await search.fill("Admin User");
    await expect(page.getByRole("table").locator("tbody tr")).toHaveCount(1);
    await page.waitForLoadState("networkidle");
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/api/users?**", async route => { await held; await route.fulfill({ status: 500, json: { error: { code: "internal", message: "W27 controlled read failure" } } }); });
    try {
      await search.fill("Held result");
      await expect(page.getByRole("table", { name: "Users", exact: true })).toHaveAttribute("aria-busy", "true");
      await audit(page, "users-pending");
    } finally { release(); }
    await expect(page.getByRole("button", { name: "Try again", exact: true })).toBeVisible();
    await audit(page, "users-error", full);
    if (full) await targets(page, page.locator(waveControls), "users-error", isMobile);
  });

  test("palette pages/actions, navigation arrival, scope and phone drawer", async ({ page, isMobile }, info) => {
    test.skip(info.project.name === "tablet", "Tablet has dedicated bulk, footer and request coverage");
    await page.goto("/users");
    await settleAnimations(page);
    const trigger = page.locator("[data-shell-header]").getByRole("button", { name: "Go to a page or task", exact: true });
    await trigger.click();
    const palette = page.getByRole("dialog", { name: "Go to a page or task", exact: true });
    const input = palette.getByRole("combobox");
    await expect(input).toBeFocused();
    if (full) await paletteReference(page, "palette-open");
    await audit(page, "palette-pages", full);
    if (full) await targets(page, palette.getByRole("option"), "palette-pages", isMobile, true);
    await input.fill("Create user");
    if (full) await paletteReference(page, "palette-create");
    await audit(page, "palette-actions");
    if (full) await targets(page, palette.getByRole("option"), "palette-actions", isMobile, true);
    await input.fill("Pro");
    await expect(palette.locator('[role="option"][aria-selected="true"]')).toContainText("Projects");
    if (full) await paletteReference(page, "palette-pro");
    await input.press("ArrowDown");
    await expect(input).toBeFocused();
    const active = await input.getAttribute("aria-activedescendant");
    expect(active).toBeTruthy();
    await expect(page.locator(`[id="${active}"]`)).toBeInViewport();
    await input.press("ArrowUp");
    await input.press("Enter");
    await expect(page.getByRole("heading", { level: 1, name: "Projects", exact: true })).toBeFocused();
    await audit(page, "palette-arrival");
    await trigger.click();
    await input.fill("Create user");
    await input.press("Enter");
    await expect(page.getByRole("heading", { level: 1, name: "New user", exact: true })).toBeFocused();
    if (full) await notBody(page);
    const crumb = page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Users", exact: true });
    await crumb.focus(); await crumb.press("Enter");
    await expect(page.getByRole("heading", { level: 1, name: "Users", exact: true })).toBeFocused();
    await audit(page, "breadcrumb-arrival");
    await page.goBack();
    await expect(page.getByRole("heading", { level: 1, name: "New user", exact: true })).toBeVisible();
    await settleAnimations(page);
    // W1-2 B3 / Gate 6 P5c: Back uses native restoration, exposed announcer and a content Tab start.
    // W2-9: the page's title is its name, as its heading says ("Create user" was the action's verb).
    await expect.poll(() => announced(page)).toBe("New user · SunnyGo");
    await tab(page);
    expect(await page.locator("#content").evaluate(el => el.contains(document.activeElement))).toBe(true);
    await audit(page, "back-arrival");
    if (isMobile) {
      await page.getByRole("button", { name: "Open navigation" }).click();
      const drawer = page.getByRole("dialog", { name: "Navigation", exact: true });
      await audit(page, "phone-drawer", full);
      if (full) await targets(page, drawer.getByRole("button", { name: "Go to a page or task", exact: true })
        .or(drawer.getByRole("link", { name: "Waiting for me", exact: true })), "phone-drawer", true);
      await drawer.getByRole("link", { name: "Users", exact: true }).press("Enter");
    } else {
      await page.getByRole("navigation", { name: "Menu", exact: true }).getByRole("link", { name: "Users", exact: true }).press("Enter");
    }
    const users = page.getByRole("heading", { level: 1, name: "Users", exact: true });
    await expect(users).toBeVisible();
    // W1-2 / Gate 6 P5d: the phone drawer returns to its trigger; the announcer names the route.
    if (isMobile) {
      await expect(page.getByRole("button", { name: "Open navigation", exact: true })).toBeFocused();
      await expect.poll(() => announced(page)).toBe("Users · SunnyGo");
    } else await expect(users).toBeFocused();
    await audit(page, "sidebar-arrival");
  });

  test("bulk confirmation: pending and failed submit, then cancel", async ({ page, isMobile }, info) => {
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
      await audit(page, "bulk-menu", full);
      if (full) await targets(page, page.getByRole("menuitem"), "bulk-menu", isMobile, true);
      await page.getByRole("menuitem", { name: "Deactivate", exact: true }).click();
    } else await bulk.getByRole("button", { name: "Deactivate", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Deactivate 1 user", exact: true });
    await audit(page, "bulk-confirmation", full);
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/api/users/bulk", async route => { await held; await route.fulfill({ status: 500, json: { error: { code: "internal", message: "W27 controlled bulk failure" } } }); });
    await dialog.getByRole("button", { name: "Deactivate users", exact: true }).press("Enter");
    try {
      await expect(dialog.locator('[aria-busy="true"]')).toBeVisible();
      if (full) await notBody(page, "bulk-submit-pending", "P5b");
      await audit(page, "bulk-submit-pending");
    } finally { release(); }
    await expect(dialog.getByRole("alert")).toBeVisible();
    if (full) await notBody(page, "bulk-submit-error");
    await audit(page, "bulk-submit-error");
    if (full) await targets(page, dialog.getByRole("button"), "bulk-submit-error", isMobile);
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    if (full) await notBody(page, "bulk-cancel", info.project.name === "desktop" ? "P5a" : undefined);
    if (full && info.project.name === "desktop") {
      await bulk.getByRole("button", { name: "Deactivate", exact: true }).press("Enter");
      await expect(dialog).toBeVisible();
      await page.keyboard.press("Escape");
      await notBody(page, "bulk-escape", "P5a");
    }
  });

  test("space scope is exposed with its full name", async ({ page, browser, isMobile }, info) => {
    test.skip(info.project.name === "tablet", "Same md+ layout as desktop");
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
      await audit(page, "space-scope", full);
      if (full) await targets(page, page.getByRole("button", { name: "Go to a page or task", exact: true }), "space-palette-trigger", isMobile);
      if (full && isMobile) {
        for (const width of [360, 390]) {
          await page.setViewportSize({ width, height: 844 });
          for (const destination of ["/", `/spaces/${id}/members`]) {
            await page.goto(destination);
            const header = page.locator("[data-shell-header]");
            if (destination === "/") await expect(header).toHaveAttribute("data-time-controls", "visible");
            else await expect(scope).toHaveText(`Space: ${name}`);
            const controls = header.getByRole("button", { name: /^(Go to a page or task|Notifications\b)/ });
            await expect(controls).toHaveCount(2);
            await targets(page, controls, `header-actions-${width}-${destination === "/" ? "home" : "members"}`, true);
          }
        }
        const narrow = await browser.newContext({ ...info.project.use, storageState: AUTH_STATE, viewport: { width: 320, height: 844 }, reducedMotion: "reduce" });
        try {
          const scoped = await narrow.newPage(); await scoped.goto(`/spaces/${id}/members`);
          await expect(scoped.locator('[data-slot="page-scope"]')).toHaveText(`Space: ${name}`);
          await reflow(scoped, "space-scope");
        } finally { await narrow.close(); }
      }
    } finally { sql(`delete from spaces where code='${code}'`); }
  });

  for (const state of ["empty", "one", "incomplete"] as const) test(`Home and queue: ${state}`, async ({ page, context, isMobile }, info) => {
    test.skip(info.project.name === "tablet", "Same md+ layout as desktop");
    clean();
    if (state !== "empty") await context.addCookies(JSON.parse(readFileSync(ADMIN, "utf8")).cookies);
    try {
      if (state === "incomplete") capped();
      for (const route of ["/", "/approvals?mine=1"]) {
        await page.goto(route);
        await expect(page.locator("h1")).toBeVisible();
        const copy = state === "empty" ? "Nothing waits for your decision" : state === "incomplete" ? "More requests may be waiting for you." : "Borobudur";
        await expect(page.getByText(copy, { exact: false }).first()).toBeVisible();
        await audit(page, `${route === "/" ? "home" : "queue"}-${state}`, full);
        if (full) await targets(page, page.locator(waitingLinks), `waiting-${state}-${route === "/" ? "home" : "queue"}`, isMobile);
      }
    } finally { clean(); }
  });

  test("request: reading/focus order and failed submit at 390, 1024 and 1440", async ({ page, context, isMobile }, info) => {
    await context.addCookies(JSON.parse(readFileSync(ADMIN, "utf8")).cookies);
    const width = info.project.name === "tablet" ? 1024 : info.project.name === "mobile" ? 390 : 1440;
    // S1: only non-touch tablet changes size; mobile flow keeps its original context/emulation.
    if (info.project.name === "tablet") await page.setViewportSize({ width, height: 900 });
    const response = await page.request.get("/api/approvals?q=Borobudur&status=pending");
    const data = await response.json();
    expect(data.items).toHaveLength(1);
    await page.goto(`/approvals/${data.items[0].id}`);
    await expect(page.getByRole("heading", { level: 1, name: "Borobudur", exact: true })).toBeVisible();
    await page.waitForLoadState("networkidle");
    const note = page.getByRole("textbox", { name: "Note", exact: true });
    await note.fill("Checked the facts; preserve this note after failure.");
    await audit(page, "request-before", full);
    const decision = page.locator("section").filter({ has: page.getByRole("heading", { level: 2, name: "Your decision", exact: true }) });
    if (full) await targets(page, decision.locator("button"), "decision-before", isMobile);
    // The accessibility tree is the reading-order proxy; spoken output is explicitly NOT VERIFIED.
    const reading = await page.locator("#content").ariaSnapshot();
    for (const heading of ["Request", "Your decision", "Approval chain"]) expect(reading).toContain(`heading "${heading}"`);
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
    // S1 regression guard also runs in dark's axe-only case, where no target measurement would check it.
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches), "request: pointer emulation preserved").toBe(isMobile);
    if (full) await targets(page, decision.locator("button"), "decision-failed", isMobile);
  });
});

test("reduced motion: shell and palette have no spatial animation", async ({ page }, info) => {
  test.skip(info.project.name === "tablet", "Same shell as desktop");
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

const announced = (page: import("@playwright/test").Page) => page.evaluate(() => {
  const host = document.querySelector("next-route-announcer"), live = host?.shadowRoot?.firstElementChild;
  return host && live && getComputedStyle(host).display !== "none" && live.getAttribute("aria-live") === "assertive" ? live.textContent : null;
});

test("ledger rejects new failures and stale entries", async ({}, info) => {
  test.skip(info.project.name !== "desktop", "Pure ledger check, once");
  expect(reconcile(["old"], ["old"])).toEqual({ unexpected: [], stale: [] });
  expect(reconcile(["old", "new"], ["old"])).toEqual({ unexpected: ["new"], stale: [] });
  expect(reconcile([], ["old"])).toEqual({ unexpected: [], stale: ["old"] });
  expect(reconcile(["moved"], ["old"])).toEqual({ unexpected: ["moved"], stale: ["old"] });
  const entry = defects.P1;
  try {
    delete defects.P1;
    const expected = expectedDefect("P1", "users-pending", "desktop", "light");
    expect(expected).toEqual([]);
    expect(reconcile([], expected)).toEqual({ unexpected: [], stale: [] });
    expect(reconcile(["regression"], expected)).toEqual({ unexpected: ["regression"], stale: [] });
  } finally { if (entry) defects.P1 = entry; }
});

test("P6: settled keyboard focus under FormFooter at all triaged sizes", async ({ browser }, info) => {
  const sizes = info.project.name === "mobile" ? [[390, 844]] : info.project.name === "tablet" ? [[834, 1112]] : [[1024, 768], [1280, 800]];
  for (const [width, height] of sizes) {
    const context = await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL, storageState: AUTH_STATE, viewport: { width: width!, height: height! }, colorScheme: "light", reducedMotion: "reduce" });
    try {
      const page = await context.newPage();
      for (const mode of info.project.name === "mobile" ? ["new", "edit"] : ["new"]) {
        let route = "/users/new";
        if (mode === "edit") {
          const data = await (await page.request.get("/api/users?q=admin@example.com")).json();
          route = `/users/${data.items.find((u: { username: string }) => u.username === "admin").id}/edit`;
        }
        await page.goto(route); await page.waitForLoadState("networkidle");
        await expect(page.getByRole("heading", { level: 1, name: mode === "new" ? "New user" : "Edit user", exact: true })).toBeVisible();
        expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches), `${mode}: footer context preserves its pointer emulation`).toBe(info.project.use.hasTouch ?? false);
        await keyboardSweep(page, `${mode}-${width}x${height}`, true);
      }
    } finally { await context.close(); }
  }
});

test("320px reflow uses its own context, once per page", async ({ browser }, info) => {
  test.skip(info.project.name !== "mobile", "320px is independent of project viewport");
  const context = await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL, storageState: ADMIN, viewport: { width: 320, height: 844 }, colorScheme: "light", reducedMotion: "reduce" });
  try {
    const page = await context.newPage();
    const data = await (await page.request.get("/api/approvals?q=Borobudur&status=pending")).json();
    for (const route of ["/users", "/", "/approvals?mine=1", `/approvals/${data.items[0].id}`, "/users/new"]) {
      await page.goto(route); await expect(page.locator("h1")).toBeVisible();
      await reflow(page, route);
    }
  } finally { await context.close(); }
});
