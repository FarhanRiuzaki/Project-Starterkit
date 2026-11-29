import { execFileSync } from "node:child_process";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { AUTH_STATE } from "./global-setup";
import { signIn } from "./helpers";

/**
 * The project's touch rule (AGENTS.md §7, design-system §0): under a coarse pointer each control answers a tap anywhere
 * in the 44 × 44 px square centred on it, so a near miss never reaches its neighbour. Nine points of that square must
 * hit the control itself. responsive.spec.ts "touch targets" (smallTouchTargets) checks the size of each hit area, not
 * whether two overlap: before this, a tap on the right of More bulk actions cleared the selection (3 of 9 points), and the
 * capped-inbox links had no touch area at all (18 px). Runs in the desktop project with a 390 px touch context.
 */
test.use({ storageState: AUTH_STATE, reducedMotion: "reduce" });

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: "reduce" as const };

/** The nine points of the 44 px square centred on `control` that land on something else (what they land on). */
function misses(control: Locator) {
  return control.evaluate((e) => {
    const r = e.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    return [-21, 0, 21].flatMap((x) => [-21, 0, 21].map((y) => [cx + x, cy + y] as const))
      .map(([x, y]) => document.elementFromPoint(x, y)).filter((h) => !e.contains(h))
      .map((h) => (h ? `${h.tagName} ${(h.getAttribute("aria-label") ?? h.textContent ?? "").trim().slice(0, 30)}` : "nothing"));
  });
}

test("More bulk actions and Clear selection each have their own 44 px touch area, and the bulk bar keeps its height", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ ...PHONE, baseURL, storageState: AUTH_STATE });
  const page = await context.newPage();
  try {
    await page.goto("/users");
    const table = page.getByRole("table", { name: "Users", exact: true });
    const frame = page.locator('[data-slot="bulk-toolbar"]').first();
    await expect(table.getByRole("checkbox", { name: "Select Admin User", exact: true })).toBeVisible();
    const rest = await frame.evaluate((e) => e.getBoundingClientRect().height);
    const tableTop = await table.evaluate((e) => e.getBoundingClientRect().top);
    await table.getByRole("checkbox", { name: "Select Admin User", exact: true }).locator("..").tap();
    const bulk = page.getByRole("region", { name: "Bulk actions", exact: true });
    const more = bulk.getByRole("button", { name: "More bulk actions", exact: true });
    const clear = bulk.getByRole("button", { name: "Clear selection", exact: true });
    await expect(more).toBeVisible();
    await expect(clear).toBeVisible();
    expect(await misses(more), "More bulk actions").toEqual([]);
    expect(await misses(clear), "Clear selection").toEqual([]);
    expect(await frame.evaluate((e) => e.getBoundingClientRect().height), "the bulk bar overlays the toolbar's footprint").toBe(rest);
    expect(await table.evaluate((e) => e.getBoundingClientRect().top), "the table does not move").toBe(tableTop);
  } finally { await context.close(); }
});

/** A statement against the E2E database (playwright.config.ts E2E_DB), the way approvals-attention.spec.ts makes its fillers. */
function sql(statement: string) {
  const db = URL.parse(process.env.E2E_DB ?? "");
  if (!db?.pathname.endsWith("_e2e")) throw new Error("runs only against the E2E database (E2E_DB, name ending in _e2e)");
  execFileSync("bun", ["-e", "const db = new Bun.SQL(process.env.E2E_DB); await db.unsafe(process.env.TOUCH_SQL); await db.close();"], { env: { ...process.env, TOUCH_SQL: statement }, stdio: "inherit" });
}
const TAG = "touch-cap";

test("the capped-inbox links on Home and on the queue have a 44 px touch area that keeps to themselves; the notice keeps its lines", async ({ browser, baseURL }) => {
  // 501 waiting requests Admin may see and Super Admin decides: Waiting for me is past its 500-candidate window
  sql(`delete from approval_requests where subject_id like '${TAG}-%'`);
  sql(`insert into approval_requests (id, module, kind, subject_id, label, requested_by, requested_at, workflow_name, rule_name, chain)
    select gen_random_uuid(), 'projects', 'archive', '${TAG}-' || i, '${TAG} filler ' || i, s.id, timestamptz '2020-01-01' + i * interval '1 second', 'Filler', 'Otherwise',
      jsonb_build_array(jsonb_build_object('name', '', 'groups', jsonb_build_array(jsonb_build_object('roles', '[]'::jsonb, 'users', jsonb_build_array(s.id), 'need', jsonb_build_object('kind', 'any')))))
    from generate_series(1, 501) i, (select id from users where username = 'superadmin') s`);
  const context = await browser.newContext({ ...PHONE, baseURL, storageState: { cookies: [], origins: [] } }); // signed out: Admin signs in below
  const page = await context.newPage();
  try {
    await signIn(page, "admin@example.com");
    await page.waitForURL((u) => u.pathname === "/");
    const check = async (where: Page, controls: { role: "link" | "button"; name: string }[]) => {
      const notice = where.locator("p").filter({ hasText: "More requests may be waiting for you." });
      await expect(notice).toBeVisible();
      for (const { role, name } of controls) {
        const control = notice.getByRole(role, { name, exact: true });
        expect(await misses(control), name).toEqual([]);
        // the area is drawn by nothing and takes no room: a link keeps its text line
        if (role === "link") expect(await control.evaluate((e) => Math.round(e.getBoundingClientRect().height)), `${name} keeps its line`).toBeLessThanOrEqual(20);
      }
    };
    await check(page, [{ role: "link", name: "Narrow in Waiting for me" }, { role: "link", name: "All requests" }]);
    await page.goto("/approvals?mine=1");
    await check(page, [{ role: "button", name: "Narrow the results" }, { role: "link", name: "All requests" }]);
  } finally {
    await context.close();
    sql(`delete from approval_requests where subject_id like '${TAG}-%'`);
  }
});
