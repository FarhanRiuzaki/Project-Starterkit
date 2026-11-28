import { execFileSync } from "node:child_process";
import path from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { AUTH_STATE, SCRATCH } from "./global-setup";
import { csrfOf, signIn } from "./helpers";

/**
 * Approval attention and return to the queue (W1-8, D4/D5) on the demo seed (Super Admin's Borobudur archive waits
 * for every Admin holder): Home's Waiting for me and the queue agree for zero, one and an incomplete zero; a viewer who
 * may see no request gets no record or hint; pages that are not about approvals ask nothing of the inbox; coming back
 * from a request restores filters, page, scroll and the row's focus (or the next row, or the heading). Rows the
 * spec adds (its projects, the fillers it writes into the E2E database) are removed at the end.
 */
test.describe.configure({ mode: "serial" });

const ADMIN_STATE = path.join(SCRATCH, "w18-admin-state.json");
const VIEWER_STATE = path.join(SCRATCH, "w18-viewer-state.json");
const PROJECTS = ["W1-8 Alpha", "W1-8 Beta", "W1-8 Gamma"] as const;
const made: Record<string, string> = {};

/** A statement against the E2E database (playwright.config.ts E2E_DB), the way helpers.ts ageReauth moves rows. */
function sql(statement: string) {
  const db = URL.parse(process.env.E2E_DB ?? "");
  if (!db?.pathname.endsWith("_e2e")) throw new Error("runs only against the E2E database (E2E_DB, name ending in _e2e)");
  execFileSync("bun", ["-e", `const db = new Bun.SQL(process.env.E2E_DB); await db.unsafe(process.env.W18_SQL); await db.close();`], { env: { ...process.env, W18_SQL: statement }, stdio: "inherit" });
}
/** `n` waiting archive requests older than the demo's, asked by Super Admin, decided only by `decider`. */
const fillers = (tag: string, n: number, decider: string, from: string) => sql(`
  insert into approval_requests (id, module, kind, subject_id, label, requested_by, requested_at, workflow_name, rule_name, chain)
  select gen_random_uuid(), 'projects', 'archive', '${tag}-' || i, '${tag} filler ' || lpad(i::text, 3, '0'), s.id, timestamptz '${from}' + i * interval '1 second', 'Filler', 'Otherwise',
    jsonb_build_array(jsonb_build_object('name', '', 'groups', jsonb_build_array(jsonb_build_object('roles', '[]'::jsonb, 'users', jsonb_build_array(d.id), 'need', jsonb_build_object('kind', 'any')))))
  from generate_series(1, ${n}) i, (select id from users where username = 'superadmin') s, (select id from users where username = '${decider}') d`);
const dropFillers = (tag: string) => sql(`delete from approval_requests where subject_id like '${tag}-%'`);

async function saveState(browser: Browser, login: string, file: string) {
  const page = await browser.newPage({ baseURL: test.info().project.use.baseURL });
  await signIn(page, login);
  await page.waitForURL((u) => u.pathname === "/");
  await page.context().storageState({ path: file });
  await page.close();
}
async function as(browser: Browser, state: string): Promise<Page> {
  return (await browser.newContext({ baseURL: test.info().project.use.baseURL, storageState: state })).newPage();
}
const home = (page: Page) => page.getByRole("region", { name: "Waiting for me" });
const waitingPanel = (page: Page) => page.locator("section").filter({ has: page.getByRole("heading", { level: 2, name: "Waiting for me" }) });
/**
 * The visible Waiting for me panel's count badge, read through retrying assertions only: the panel filter goes by the
 * heading's role, so a page still held hidden by the page transition (rows and count already in the DOM) never matches.
 */
const countBadge = (page: Page) => waitingPanel(page).locator("header [data-slot=count-badge]");
/** The row the focused element sits in (its data-key), or the focused element's tag when it is not in a row. */
const focusedRow = (page: Page) => page.evaluate(() => document.activeElement?.closest<HTMLElement>("tr[data-key]")?.dataset.key ?? document.activeElement?.tagName ?? null);
const rowOf = (page: Page, label: string) => page.locator("tr[data-key]").filter({ hasText: label });
const breadcrumb = (page: Page) => page.getByRole("navigation", { name: "Breadcrumb" });

test.beforeAll(async ({ browser }) => {
  await saveState(browser, "admin@example.com", ADMIN_STATE);
  await saveState(browser, "viewer@example.com", VIEWER_STATE);
  // three projects older than the binding's 14 days, whose archiving Super Admin asks for: they wait for Admin
  const sa = await as(browser, AUTH_STATE);
  const csrf = await csrfOf(sa);
  for (const name of PROJECTS) made[name] = (await (await sa.request.post("/api/projects", { headers: { "x-csrf-token": csrf }, data: { name } })).json()).id;
  sql(`update projects set created_at = now() - interval '30 days' where name like 'W1-8 %'`);
  for (const name of PROJECTS) {
    const r = await sa.request.patch(`/api/projects/${made[name]}`, { headers: { "x-csrf-token": csrf }, data: { status: "archived" } });
    expect((await r.json()).pendingApproval, `${name} waits for approval`).toBeTruthy();
  }
  await sa.context().close();
});

test.afterAll(async ({ browser }) => {
  dropFillers("w18p"); dropFillers("w18c");
  const sa = await as(browser, AUTH_STATE);
  const csrf = await csrfOf(sa);
  for (const id of Object.values(made)) await sa.request.delete(`/api/projects/${id}`, { headers: { "x-csrf-token": csrf } });
  await sa.context().close();
});

test("zero: one line on Home and the same answer in the queue, by keyboard; the viewer sees no record", async ({ browser }) => {
  for (const state of [AUTH_STATE, VIEWER_STATE]) {
    // Super Admin asked for every waiting request, so none is theirs to decide; the viewer can open no project
    const page = await as(browser, state);
    await page.goto("/");
    const line = home(page);
    await expect(line).toContainText("Nothing waits for your decision.");
    expect((await line.boundingBox())!.height, "one compact line").toBeLessThanOrEqual(40);
    await expect(page.getByText(/may be waiting/)).toHaveCount(0);
    const link = line.getByRole("link", { name: "Open Waiting for me" });
    for (let i = 0; i < 80 && !(await link.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
    await expect(link).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/approvals\?mine=1$/);
    await expect(waitingPanel(page)).toContainText("Nothing waits for your decision");
    await page.context().close();
  }
  const viewer = await as(browser, VIEWER_STATE);
  for (const q of ["mine=1", "", "status=pending"]) expect(await (await viewer.request.get(`/api/approvals?${q}`)).json()).toEqual({ items: [], total: 0, page: 1, pageSize: 15 });
  await viewer.goto("/approvals");
  await expect(viewer.getByText("No requests yet")).toBeVisible();
  await viewer.context().close();
});

test("one and more: Home and the queue show the same rows and exact count; a decision refreshes Home without a reload", async ({ browser }) => {
  const page = await as(browser, ADMIN_STATE);
  await page.goto("/");
  await expect(waitingPanel(page)).toContainText("Borobudur");
  for (const name of PROJECTS) await expect(waitingPanel(page)).toContainText(name);
  await expect(countBadge(page)).toHaveText("4");
  await waitingPanel(page).getByRole("link", { name: "Open Waiting for me" }).click();
  await expect(page).toHaveURL(/\/approvals\?mine=1$/);
  await expect(waitingPanel(page).locator("tr[data-key]")).toHaveCount(4);
  await expect(countBadge(page)).toHaveText("4");

  // decide Alpha from Home: Home is not the queue, so the page stays and focus goes to its heading, not the body
  await page.goto("/");
  await waitingPanel(page).getByRole("link", { name: "W1-8 Alpha" }).click();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByText("Approval given.")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: "Dashboard" }).click();
  await expect(page).toHaveURL("/");
  await expect(waitingPanel(page)).not.toContainText("W1-8 Alpha");
  await expect(countBadge(page)).toHaveText("3");
  await page.context().close();
});

test("return to the queue: filters, page and scroll; the same row, else the next, else the heading; a page gone is clamped", async ({ browser }) => {
  fillers("w18p", 15, "admin", "2021-01-01T00:00:00Z"); // older than the demo's: page 1 is all fillers
  const page = await as(browser, ADMIN_STATE);
  await page.setViewportSize({ width: 1440, height: 700 });
  // page 1, scrolled to its end: open the last row, come back through the breadcrumb's "Waiting for me"
  await page.goto("/approvals?mine=1");
  await expect(page.locator("tr[data-key]")).toHaveCount(15);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const scrolled = await page.evaluate(() => window.scrollY);
  expect(scrolled).toBeGreaterThan(100);
  const last = rowOf(page, "w18p filler 015");
  const lastId = await last.getAttribute("data-key");
  await last.getByRole("link", { name: "w18p filler 015" }).click();
  await expect(breadcrumb(page).getByRole("link", { name: "Waiting for me" })).toBeVisible();
  await breadcrumb(page).getByRole("link", { name: "Waiting for me" }).click();
  await expect(page).toHaveURL(/\/approvals\?mine=1$/);
  await expect.poll(() => focusedRow(page)).toBe(lastId);
  expect(Math.abs((await page.evaluate(() => window.scrollY)) - scrolled)).toBeLessThanOrEqual(2);

  // Back: the same row gets focus; the browser keeps its own scroll
  await last.getByRole("link", { name: "w18p filler 015" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "w18p filler 015" })).toBeVisible();
  await page.goBack();
  await expect.poll(() => focusedRow(page)).toBe(lastId);

  // page 2 under a status filter (Borobudur, Beta, Gamma): deciding Beta returns to page 2 with focus on Gamma
  await page.goto("/approvals?mine=1&status=pending&page=2");
  await expect(page.locator("tr[data-key]")).toHaveCount(3);
  const gamma = await rowOf(page, "W1-8 Gamma").getAttribute("data-key");
  await rowOf(page, "W1-8 Beta").getByRole("link", { name: "Review" }).click();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page).toHaveURL(/\/approvals\?mine=1&status=pending&page=2$/);
  await expect(page.getByText("Approval given.")).toBeVisible();
  await expect.poll(() => focusedRow(page)).toBe(gamma);
  // deciding Gamma, the last row: none after it, so the heading
  await rowOf(page, "W1-8 Gamma").getByRole("link", { name: "Review" }).click();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page).toHaveURL(/page=2/);
  await expect(page.locator("tr[data-key]")).toHaveCount(1);
  await expect.poll(() => focusedRow(page)).toBe("H1");

  // Borobudur alone on page 2; two fillers go while it is open, so page 2 is past the end: back on page 1, on its row
  const borobudur = await rowOf(page, "Borobudur").getAttribute("data-key");
  await rowOf(page, "Borobudur").getByRole("link", { name: "Borobudur" }).click();
  sql(`delete from approval_requests where subject_id in ('w18p-1', 'w18p-2')`);
  await breadcrumb(page).getByRole("link", { name: "Waiting for me" }).click();
  await expect.poll(() => { const u = new URL(page.url()); return [u.pathname, u.searchParams.get("mine"), u.searchParams.get("status"), u.searchParams.get("page")]; })
    .toEqual(["/approvals", "1", "pending", null]);
  await expect.poll(() => focusedRow(page)).toBe(borobudur);
  dropFillers("w18p");
  await page.context().close();
});

test("capped zero: Home and the queue say more may be waiting, with Narrow and All requests; narrowing finds the request past the window", async ({ browser }) => {
  fillers("w18c", 501, "superadmin", "2020-01-01T00:00:00Z"); // Admin may see them, Super Admin decides them
  const page = await as(browser, ADMIN_STATE);
  await page.goto("/");
  const notice = waitingPanel(page).getByText("More requests may be waiting for you.");
  await expect(notice).toBeVisible();
  await expect(page.getByText("Nothing waits for your decision")).toHaveCount(0);
  await expect(countBadge(page), "no count for an incomplete zero").toHaveCount(0);
  await expect(waitingPanel(page).getByRole("link", { name: "All requests" })).toHaveAttribute("href", "/approvals");
  await waitingPanel(page).getByRole("link", { name: "Narrow in Waiting for me" }).click();
  await expect(page).toHaveURL(/\/approvals\?mine=1$/);
  // the page transition shows Home's copy over the queue for a moment: wait for the queue to be shown (its heading
  // is readable by role only then), then until Home's leaving copy is gone
  await expect(page.getByRole("heading", { level: 1, name: "Approvals" })).toBeVisible();
  await expect(page.getByText("More requests may be waiting for you.")).toHaveCount(1);
  await expect(page.getByText("More requests may be waiting for you.")).toBeVisible();
  await expect(page.getByText("None of the checked requests waits for you")).toBeVisible();
  await expect(page.getByText("Nothing waits for your decision")).toHaveCount(0);
  await page.getByRole("button", { name: "Narrow the results" }).click();
  await expect(page.getByRole("dialog", { name: "Filters" }).or(page.locator("[data-slot=floating-filters]")).first()).toBeVisible();
  await page.getByRole("textbox", { name: "Search approvals", exact: true }).filter({ visible: true }).fill("Borobudur");
  await expect(rowOf(page, "Borobudur")).toBeVisible();
  await expect(page.getByText("More requests may be waiting for you.")).toHaveCount(0);
  await page.goto("/approvals?mine=1");
  await page.getByRole("link", { name: "All requests" }).first().click();
  await expect(page).toHaveURL(/\/approvals$/);

  // the viewer: the same 502 waiting requests leave no trace
  const viewer = await as(browser, VIEWER_STATE);
  await viewer.goto("/");
  await expect(home(viewer)).toContainText("Nothing waits for your decision.");
  await expect(viewer.getByText(/may be waiting/)).toHaveCount(0);
  expect(await (await viewer.request.get("/api/approvals?mine=1")).json()).toEqual({ items: [], total: 0, page: 1, pageSize: 15 });
  await viewer.context().close();
  dropFillers("w18c");
  await page.context().close();
});

test("pages that are not about approvals ask nothing of the inbox, on a document load or a client navigation", async ({ browser }) => {
  const page = await as(browser, ADMIN_STATE);
  const asked: string[] = [];
  page.on("request", (r) => { if (/\/api\/approval/.test(new URL(r.url()).pathname)) asked.push(`${r.method()} ${r.url()}`); });
  for (const path of ["/users", "/projects", "/audit/activity", "/me"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  }
  const menu = page.getByRole("navigation", { name: "Menu" });
  for (const name of ["Users", "Projects", "Activity log", "Profile"]) {
    await menu.getByRole("link", { name, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  }
  await page.waitForLoadState("networkidle");
  expect(asked).toEqual([]);
  await page.context().close();
});
