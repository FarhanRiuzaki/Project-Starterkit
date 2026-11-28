import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { type Browser, expect, type Page, test, type TestInfo } from "@playwright/test";
import { SCRATCH } from "./global-setup";
import { signIn } from "./helpers";

/**
 * Approvals queue truth and return, at every width (W1-8 review B1–B5; desktop, tablet and mobile): a filter change
 * that is still loading never says nothing waits; Waiting for me is in the navigation on any page; the place in the
 * queue comes back however slow the return is, through the breadcrumb a phone shows too; a filtered page left empty
 * goes back to page 1. Admin User decides the demo's Borobudur; the requests this spec adds to the E2E database are
 * removed after each test.
 */
test.describe.configure({ mode: "serial" });

/** One Admin session for every project (each sign-in counts against the 5-per-minute limit per username). */
const ADMIN_STATE = path.join(SCRATCH, "w18q-admin.json");

function sql(statement: string) {
  const db = URL.parse(process.env.E2E_DB ?? "");
  if (!db?.pathname.endsWith("_e2e")) throw new Error("runs only against the E2E database (E2E_DB, name ending in _e2e)");
  execFileSync("bun", ["-e", "const db = new Bun.SQL(process.env.E2E_DB); await db.unsafe(process.env.W18_SQL); await db.close();"], { env: { ...process.env, W18_SQL: statement }, stdio: "inherit" });
}
/** `n` waiting archive requests labelled `<label> 001…`, asked by Super Admin, decided only by `decider`, from `from` on. */
const fillers = (tag: string, label: string, n: number, decider: string, from: string) => sql(`
  insert into approval_requests (id, module, kind, subject_id, label, requested_by, requested_at, workflow_name, rule_name, chain)
  select gen_random_uuid(), 'projects', 'archive', '${tag}-' || i, '${label} ' || lpad(i::text, 3, '0'), s.id, timestamptz '${from}' + i * interval '1 second', 'Filler', 'Otherwise',
    jsonb_build_array(jsonb_build_object('name', '', 'groups', jsonb_build_array(jsonb_build_object('roles', '[]'::jsonb, 'users', jsonb_build_array(d.id), 'need', jsonb_build_object('kind', 'any')))))
  from generate_series(1, ${n}) i, (select id from users where username = 'superadmin') s, (select id from users where username = '${decider}') d`);
const TAG = "w18q";
const drop = () => sql(`delete from approval_requests where subject_id like '${TAG}-%'`);

async function admin(browser: Browser, info: TestInfo, options: Parameters<Browser["newContext"]>[0] = {}): Promise<Page> {
  return (await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL, storageState: ADMIN_STATE, ...options })).newPage();
}
const focusedRow = (page: Page) => page.evaluate(() => document.activeElement?.closest<HTMLElement>("tr[data-key]")?.dataset.key ?? document.activeElement?.tagName ?? null);
const rowOf = (page: Page, label: string) => page.locator("tr[data-key]").filter({ hasText: label });
const search = (page: Page) => Object.fromEntries(new URL(page.url()).searchParams);
const crumb = (page: Page, name: string) => page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name, exact: true });
/** Open a row's request: a tap on a touch screen, a click elsewhere. */
async function open(page: Page, label: string, isMobile: boolean) {
  const link = rowOf(page, label).getByRole("link", { name: label, exact: true });
  if (isMobile) await link.tap(); else await link.click();
  await expect(page.getByRole("heading", { level: 1, name: label })).toBeVisible();
}

test.beforeAll(async ({ browser }, info) => {
  drop();
  if (existsSync(ADMIN_STATE)) {
    const ctx = await browser.newContext({ baseURL: info.project.use.baseURL, storageState: ADMIN_STATE });
    const live = (await ctx.request.get("/api/me")).ok();
    await ctx.close();
    if (live) return;
  }
  const page = await browser.newPage({ baseURL: info.project.use.baseURL });
  await signIn(page, "admin@example.com");
  await page.waitForURL((u) => u.pathname === "/");
  await page.context().storageState({ path: ADMIN_STATE });
  await page.close();
});
test.afterEach(() => drop());

test("B1: a filter change still loading never says nothing waits; it says so once the incomplete answer is in", async ({ browser }, info) => {
  fillers(TAG, "W18Q capped", 501, "superadmin", "2020-01-01T00:00:00Z"); // Admin sees them; Borobudur is past the window
  const page = await admin(browser, info);
  await page.goto("/approvals?mine=1&q=zzz-no-match");
  await expect(page.getByText("No requests match")).toBeVisible();
  let release!: () => void;
  const released = new Promise<void>((r) => { release = r; });
  let held = false;
  await page.route((u) => u.pathname === "/api/approvals" && u.searchParams.get("mine") === "1" && !u.searchParams.has("q"), async (route) => {
    held = true; await released; await route.continue();
  });
  // the list's own search (W1-4: visible in the toolbar at every width, one field per layout): clear it and commit
  const box = page.getByRole("textbox", { name: "Search approvals", exact: true }).filter({ visible: true });
  await box.fill("");
  await box.press("Enter");
  await expect.poll(() => search(page).q ?? null).toBeNull();
  await expect.poll(() => held).toBe(true);
  await page.waitForTimeout(500);
  await expect(page.getByText("Nothing waits for your decision")).toHaveCount(0);
  await expect(page.getByText("No requests match")).toHaveCount(0);
  await expect(page.getByText("Loading the requests that match…")).toHaveCount(1);
  release();
  await expect(page.getByText("More requests may be waiting for you.")).toHaveCount(1);
  await expect(page.getByText("Nothing waits for your decision")).toHaveCount(0);
  await page.context().close();
});

test("B2: Waiting for me is a labelled link in the navigation on any page, not only under Approvals", async ({ browser, isMobile }, info) => {
  const check = async (page: Page, touch: boolean) => {
    await page.goto("/users");
    await expect(page.getByRole("heading", { level: 1, name: "Users" })).toBeVisible();
    let nav = page.getByRole("navigation", { name: "Menu" });
    if (touch) {
      await page.getByRole("button", { name: "Open navigation" }).tap();
      nav = page.getByRole("dialog", { name: "Navigation" });
    }
    const link = nav.getByRole("link", { name: "Waiting for me", exact: true });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", "/approvals?mine=1");
    if (touch) await link.tap(); else await link.click();
    await expect(page).toHaveURL(/\/approvals\?mine=1$/);
    await expect(page.getByRole("heading", { level: 2, name: "Waiting for me" })).toBeVisible();
  };
  if (info.project.name === "tablet") {
    // the 834 px rail lists it in Approvals' menu; a touch tablet opens the drawer instead
    const page = await admin(browser, info, { viewport: { width: 1024, height: 768 }, hasTouch: true });
    await check(page, true);
    await page.context().close();
  } else {
    const page = await admin(browser, info);
    await check(page, isMobile);
    await page.context().close();
  }
});

test("B4: the Approvals crumb, the one a phone shows, leads back to the queue's filters and page, on the same row", async ({ browser, isMobile }, info) => {
  fillers(TAG, "W18Q return", 15, "admin", "2021-01-01T00:00:00Z"); // older than Borobudur: page 2 holds it alone
  const page = await admin(browser, info);
  await page.goto("/approvals?mine=1&status=pending&page=2");
  await expect(page.locator("tr[data-key]")).toHaveCount(1);
  const borobudur = await rowOf(page, "Borobudur").getAttribute("data-key");
  await open(page, "Borobudur", isMobile);
  await expect(crumb(page, "Approvals")).toHaveAttribute("href", "/approvals?mine=1&status=pending&page=2");
  await crumb(page, "Approvals").click();
  await expect.poll(() => search(page)).toEqual({ mine: "1", status: "pending", page: "2" });
  await expect.poll(() => focusedRow(page)).toBe(borobudur);
  await page.context().close();
});

test("B3: a return held 11.5 s (a slow network) still restores the scroll and the row, and is then used up", async ({ browser, isMobile }, info) => {
  test.setTimeout(60_000);
  fillers(TAG, "W18Q return", 15, "admin", "2021-01-01T00:00:00Z");
  const page = await admin(browser, info, isMobile ? {} : { viewport: { width: info.project.use.viewport!.width, height: 600 } });
  await page.goto("/approvals?mine=1&status=pending");
  await expect(page.locator("tr[data-key]")).toHaveCount(15);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const y = await page.evaluate(() => Math.round(window.scrollY));
  expect(y).toBeGreaterThan(100);
  const last = await rowOf(page, "W18Q return 015").getAttribute("data-key");
  await open(page, "W18Q return 015", isMobile);
  // the origin the app saved when the row was opened (a tap can move the page a few px before that)
  const saved = await page.evaluate(() => Math.round((JSON.parse(sessionStorage.getItem("approvals:return")!) as { scrollY: number }).scrollY));
  expect(saved).toBeGreaterThan(100);
  let slow = 0;
  await page.route((u) => u.pathname === "/approvals" || u.pathname === "/api/approvals", async (route) => {
    if (route.request().headers()["next-router-prefetch"]) return route.continue();
    slow++; await new Promise((r) => setTimeout(r, 11_500)); await route.continue();
  });
  await crumb(page, "Approvals").click();
  await expect.poll(() => slow, { timeout: 5_000 }).toBeGreaterThan(0);
  await expect.poll(() => focusedRow(page), { timeout: 25_000 }).toBe(last);
  expect(Math.abs((await page.evaluate(() => Math.round(window.scrollY))) - saved)).toBeLessThanOrEqual(2);
  expect(search(page)).toEqual({ mine: "1", status: "pending" });
  expect(await page.evaluate(() => sessionStorage.getItem("approvals:return"))).toBeNull();
  await page.context().close();
});

test("B5: deciding the last row of a filtered page 2 that is now empty leaves page 1 with the filters and the heading focused", async ({ browser, isMobile }, info) => {
  test.setTimeout(60_000);
  fillers(TAG, "W18Q empty", 16, "admin", "2021-01-01T00:00:00Z");
  const page = await admin(browser, info);
  await page.goto(`/approvals?mine=1&q=${encodeURIComponent("W18Q empty")}&page=2`);
  await expect(page.locator("tr[data-key]")).toHaveCount(1);
  await open(page, "W18Q empty 016", isMobile);
  sql(`delete from approval_requests where subject_id like '${TAG}-%' and subject_id <> '${TAG}-16'`);
  await page.locator("#decision-note").fill("Checked");
  await page.getByRole("button", { name: "Reject", exact: true }).click();
  await expect(page.getByText("Request rejected.")).toBeVisible();
  await expect.poll(() => search(page)).toEqual({ mine: "1", q: "W18Q empty" });
  await expect(page.getByText("No requests match")).toBeVisible();
  await expect.poll(() => focusedRow(page)).toBe("H1");
  await page.context().close();
});
