import { execFileSync } from "node:child_process";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { SpaceMemberDto } from "@starterkit/shared/contracts/spaces";
import { AUTH_STATE, SCRATCH } from "./global-setup";
import { axeSerious, csrfOf, expectNoHorizontalScroll, settleAnimations, signIn } from "./helpers";

test.use({ storageState: AUTH_STATE, reducedMotion: "reduce" });

const fixtureSpaces: string[] = [];

test.afterEach(() => {
  if (!fixtureSpaces.length) return;
  if (!URL.parse(process.env.E2E_DB ?? "")?.pathname.endsWith("_e2e")) throw new Error("Report fixtures require an isolated E2E database");
  const cleanup = `const db = new Bun.SQL(process.env.E2E_DB);
    const ids = JSON.parse(process.env.REPORT_FIXTURE_IDS);
    await db\`delete from spaces where id in \${db(ids)} and (code like 'report-%' or code like 'nav-%')\`;
    await db.close();`;
  execFileSync("bun", ["-e", cleanup], { env: { ...process.env, REPORT_FIXTURE_IDS: JSON.stringify(fixtureSpaces) } });
  fixtureSpaces.length = 0;
});

async function createSpace(page: Page, headers: Record<string, string>, prefix: string, name: string) {
  const r = await page.request.post("/api/spaces", { headers, data: { code: `${prefix}-${crypto.randomUUID().slice(0,8)}`, name } });
  expect(r.status()).toBe(201);
  const space = (await r.json()).id as string;
  fixtureSpaces.push(space);
  return space;
}

async function fixture(page: Page) {
  const headers = { "x-csrf-token": await csrfOf(page) };
  const space = await createSpace(page, headers, "report", "Report acceptance");
  return { space, headers, root: `/spaces/${space}/reports`, apiRoot: `/api/spaces/${space}/reports` };
}
async function create(page: Page, root: string, name: string, includeFields = true) {
  await page.goto(`${root}/templates`);
  await page.getByRole("link", { name: "New report design" }).click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill(name);
  await page.getByRole("combobox", { name: "Dataset", exact: true }).selectOption({ label: "spaces / Space members (v1)" });
  if (includeFields) await page.getByRole("checkbox", { name: "Start with dataset columns" }).check();
  await page.getByRole("button", { name: "Create and design" }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(page.getByRole("button", { name: "Activate version" })).toBeVisible();
  return new URL(page.url()).pathname;
}
async function pane(page: Page, name: "Data" | "Settings", action: () => Promise<void>) {
  const section = name === "Data" ? "fields" : "settings";
  const show = page.getByRole("button", { name: `Show ${section}`, exact: true });
  if (await show.isVisible()) await show.click();
  await action();
  const hide = page.getByRole("button", { name: `Hide ${section}`, exact: true });
  if (await hide.isVisible()) await hide.click();
}
async function headingEdit(page: Page, value: string) {
  await page.getByRole("region", { name: "Canvas" }).getByRole("button", { name: /Display name/ }).first().click();
  await pane(page,"Settings",async () => { await page.getByLabel("Column heading").fill(value); });
}

test("design, activate and independently read every downloaded roster format", async ({ page }, info) => {
  test.setTimeout(150_000);
  const { space, root, headers } = await fixture(page);
  const viewer = (await (await page.request.get("/api/users?q=viewer%40example.com")).json()).items[0];
  expect((await page.request.put(`/api/spaces/${space}/members/${viewer.id}`,{ headers, data: { roles: ["viewer"] } })).status()).toBe(200);
  const members = (await (await page.request.get(`/api/spaces/${space}/members`)).json()).items as SpaceMemberDto[];
  const rows = members.sort((a,b) => a.userId.localeCompare(b.userId)).map(m => [m.name, "••••",m.roleNames.join(", "),String(m.active)]);
  for (const format of ["csv","xlsx","txt","pdf"]) {
    const name = `Roster ${format.toUpperCase()}`;
    await create(page,root,name);
    await pane(page,"Data",async () => {
      if (format === "csv") {
        const source = page.locator("fieldset summary").filter({ hasText: "Data source · spaces" });
        await source.evaluate(el => el.scrollIntoView({ block: "center" }));
        await source.click();
        const references = page.getByRole("list", { name: "Referenced tables" });
        for (const table of ["users (id)", "roles (key)", "spaces (id)"]) await expect(references).toContainText(table);
      }
      for (const label of ["Display name","Username","Role names","Active"]) await expect(page.getByRole("button",{ name: `Add ${label} as a column` })).toBeVisible();
    });
    await headingEdit(page,"Member");
    await page.getByRole("button",{ name: "Undo" }).click();
    await expect(page.getByRole("region",{ name: "Canvas" }).getByRole("button",{ name: "Column 1: Display name" })).toBeVisible();
    await page.getByRole("button",{ name: "Redo" }).click();
    await page.getByRole("button",{ name: "Report settings" }).click();
    await page.getByRole("radio", { name: format === "txt" ? "Text" : format.toUpperCase(), exact: true }).click();
    await pane(page,"Settings",async () => {
      await page.getByLabel("Filename",{ exact: true }).fill("{name}-{param.period}-{date}");
      await expect(page.getByLabel("Delimiter")).toHaveCount(format === "csv" ? 1 : 0);
      await expect(page.getByLabel("Column separator")).toHaveCount(format === "txt" ? 1 : 0);
    });
    const selectColumn = async () => page.getByRole("region", { name: "Canvas" }).getByRole("button", { name: "Column 1: Member" }).click();
    const setFormat = async (next: string) => {
      await page.getByRole("button", { name: "Report settings" }).click();
      await page.getByRole("radio", { name: next === "txt" ? "Text" : next.toUpperCase(), exact: true }).click();
    };
    await selectColumn();
    await pane(page, "Settings", async () => {
      if (format === "csv") {
        await expect(page.getByText("CSV has no column width or alignment.", { exact: false })).toBeVisible();
        await expect(page.getByLabel("Alignment", { exact: true })).toHaveCount(0);
      } else {
        const label = { txt: "Character width", xlsx: "Spreadsheet width", pdf: "Relative width" }[format]!;
        await page.getByLabel(label, { exact: true }).fill("42");
        await page.getByLabel("Alignment", { exact: true }).selectOption("right");
      }
    });
    if (format !== "csv") {
      await setFormat("csv"); await selectColumn();
      await pane(page, "Settings", async () => { await expect(page.getByLabel("Alignment", { exact: true })).toHaveCount(0); });
      await setFormat(format); await selectColumn();
      await pane(page, "Settings", async () => {
        await expect(page.getByLabel({ txt: "Character width", xlsx: "Spreadsheet width", pdf: "Relative width" }[format]!, { exact: true })).toHaveValue("42");
        await expect(page.getByLabel("Alignment", { exact: true })).toHaveValue("right");
        // Return to the reference layout used by the independent downloaded-file reader.
        await page.getByLabel({ txt: "Character width", xlsx: "Spreadsheet width", pdf: "Relative width" }[format]!, { exact: true }).fill("20");
        await page.getByLabel("Alignment", { exact: true }).selectOption("left");
      });
    }
    await page.getByLabel("period",{ exact: true }).fill("December");
    await page.getByRole("button",{ name: "Preview sample" }).click();
    const preview = page.getByRole("region",{ name: "Sample preview" });
    await expect(preview.getByRole("columnheader",{ name: "Member" })).toBeVisible();
    await expect(preview.getByText("••••",{ exact: true })).toHaveCount(rows.length);
    await expect(preview).toContainText("Totals apply to the sample");
    await page.getByRole("button",{ name: "Activate version" }).click();
    await expect(page.getByRole("button",{ name: "Undo" })).toHaveCount(0);
    await page.getByRole("button",{ name: "Generate report" }).click();
    const download = page.getByRole("link",{ name: "Download file" });
    await expect(download).toBeVisible({ timeout: 30_000 });
    const pending = page.waitForEvent("download");
    await download.click();
    const item = await pending;
    expect(item.suggestedFilename()).toContain("December");
    expect(item.suggestedFilename()).toMatch(new RegExp(`\\.${format}$`));
    const file = info.outputPath(`roster.${format}`);
    await item.saveAs(file);
    execFileSync(process.env.REPORT_READER_PYTHON || "python3", [path.join(import.meta.dirname,"readers/report.py"),file,JSON.stringify({ headers: ["Member","Username","Role names","Active"],rows })]);
    await page.goto(root);
    await expect(page.getByRole("link",{ name, exact: true }).first()).toBeVisible();
  }
});

test("filtering the roster updates the count in its header and the text file preview", async ({ page }) => {
  const { root } = await fixture(page);
  await create(page, root, "Member count", false);
  const canvas = page.getByRole("region", { name: "Canvas" });
  await expect(canvas.getByText("Drag a field here to add your first column")).toBeVisible();
  await canvas.getByRole("combobox", { name: "Add a column" }).selectOption({ label: "Display name" });
  await page.getByRole("radiogroup", { name: "File format" }).getByRole("radio", { name: "Text", exact: true }).click();
  await canvas.getByRole("button", { name: "Header block", exact: true }).click();
  await pane(page, "Settings", async () => {
    await page.getByRole("button", { name: "Add a line" }).click();
    await page.getByLabel("Line 1 label", { exact: true }).fill("Members");
    await page.getByLabel("Line 1 value", { exact: true }).selectOption("count");
  });
  const text = canvas.getByLabel("Fixed-width text preview");
  await expect(text).toContainText("Members 1");
  await canvas.getByRole("button", { name: "Add filter" }).click();
  await canvas.getByLabel("Filter field").selectOption({ label: "Active" });
  await canvas.getByLabel("Filter value", { exact: true }).selectOption("false");
  await canvas.getByRole("button", { name: "Apply filter" }).click();
  await expect(text).toContainText("Members 0");
  await canvas.getByRole("button", { name: "Active is false" }).click();
  await canvas.getByRole("button", { name: "Filter actions" }).click();
  await page.getByRole("menuitem", { name: "Remove filter" }).click();
  await expect(text).toContainText("Members 1");
  await canvas.getByRole("button", { name: "Data only" }).click();
  await expect(text).toBeVisible();
  await expect(text).not.toContainText("Members");
  await expect(text).not.toContainText("Display name");
});

test("invalid draft, grouped typing, save failure, retry focus and two-tab conflict", async ({ page, context }) => {
  test.setTimeout(60_000);
  const { root } = await fixture(page);
  const url = await create(page,root,"Changes");
  await headingEdit(page,"");
  await expect(page.getByRole("heading",{ name: "Saved · Revision 2" })).toBeVisible();
  await page.getByRole("button",{ name: "Activate version" }).click();
  await expect(page.getByRole("status").filter({ hasText: /header|heading/i }).first()).toBeVisible();
  await page.getByRole("button",{ name: "Preview sample" }).click();
  await expect(page.getByRole("region",{ name: "Sample preview" })).toContainText("columns.0.header");
  await page.getByRole("button",{ name: "Undo" }).click();
  await expect(page.getByRole("heading",{ name: "Saved · Revision 3" })).toBeVisible();

  const other = await context.newPage();
  await other.goto(url);
  await expect(other.getByRole("heading",{ name: "Saved · Revision 3" })).toBeVisible();
  const versionPath = `**/api${url}`;
  await page.route(versionPath, route => route.request().method() === "PATCH" ? route.abort("failed") : route.continue());
  await pane(page,"Settings",async () => {
    const text = page.getByLabel("Column heading");
    await text.fill(""); await text.pressSequentially("Member");
  });
  await expect(page.getByRole("button",{ name: "Retry save" })).toBeVisible();
  await pane(page,"Settings",async () => { await page.getByLabel("Column heading").fill("Newest local"); });
  await page.unroute(versionPath);
  await page.getByRole("button",{ name: "Retry save" }).focus(); await page.keyboard.press("Enter");
  await expect(page.getByRole("heading",{ name: "Saved · Revision 4" })).toBeFocused();
  await expect(page.getByRole("region",{ name: "Canvas" })).toContainText("Newest local");
  await headingEdit(other,"Second tab");
  await expect(other.getByRole("button",{ name: "Copy local JSON" })).toBeVisible();
  await expect(other.getByRole("region",{ name: "Canvas" })).toContainText("Second tab");
  await other.getByRole("button",{ name: "Reload saved version" }).click();
  await expect(other.getByRole("region",{ name: "Canvas" })).toContainText("Newest local");
  await other.close();
});

for (const colorScheme of ["light","dark"] as const) {
  test(`${colorScheme} designer and library fit and expose accessible controls`, async ({ page },info) => {
    if (info.project.name === "mobile") await page.setViewportSize({ width: 360,height: 800 });
    await page.emulateMedia({ colorScheme });
    const { root } = await fixture(page);
    await create(page,root,"Space roster");
    for (const surface of ["designer","library"]) {
      if (surface === "library") {
        await page.getByRole("button",{ name: "Test with real data" }).click();
        await expect(page.getByRole("link",{ name: "Download file" })).toBeVisible({ timeout: 30_000 });
        await page.goto(root);
        await expect(page.getByRole("link",{ name: "Space roster", exact: true }).first()).toBeVisible();
      }
      await expectNoHorizontalScroll(page);
      expect(await axeSerious(page)).toEqual([]);
      await settleAnimations(page);
      await page.screenshot({ path: path.join(SCRATCH,`${surface}-${info.project.name}-${colorScheme}.png`),animations: "disabled",scale: "css" });
    }
  });
}

test("a slow preview retains the sample and never replaces a newer edit", async ({ page }) => {
  const { root } = await fixture(page);
  await create(page,root,"Preview changes");
  const preview = page.getByRole("region",{ name: "Sample preview" });
  const button = page.getByRole("button",{ name: "Preview sample" });
  await button.click();
  await expect(preview.getByRole("columnheader",{ name: "Display name" })).toBeVisible();
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/preview",async route => { const response = await route.fetch(); await hold; await route.fulfill({ response }).catch(() => {}); },{ times: 1 });
  try {
    await button.click();
    await expect(preview.getByRole("columnheader",{ name: "Display name" })).toBeVisible({ timeout: 2000 });
    await headingEdit(page,"Updated");
  } finally { release(); }
  await expect(preview.getByRole("columnheader",{ name: "Updated" })).toBeVisible();
});

test("generated samples respect ownership and current space permissions", async ({ page,browser }) => {
  test.setTimeout(60_000);
  const { space,root,headers } = await fixture(page);
  const viewer = (await (await page.request.get("/api/users?q=viewer%40example.com")).json()).items[0];
  const membership = `/api/spaces/${space}/members/${viewer.id}`;
  expect((await page.request.put(membership,{ headers,data: { roles: ["demo_report_editor"] } })).status()).toBe(200);
  const version = await create(page,root,"Private sample");
  await page.getByRole("button",{ name: "Test with real data" }).click();
  await expect(page.getByRole("link",{ name: "Download file" })).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(url => url.pathname === version);
  const owned = (await page.getByRole("link", { name: "Sample details" }).getAttribute("href"))!;
  const ctx = await browser.newContext({ baseURL: new URL(page.url()).origin, storageState: { cookies: [],origins: [] } });
  const other = await ctx.newPage();
  try {
    await signIn(other,"viewer"); await other.waitForURL(u => u.pathname === "/");
    await other.goto(root); await expect(other.getByRole("link",{ name: "Private sample" })).toHaveCount(0);
    await other.goto(owned);
    await expect(other.getByRole("link",{ name: "Download file" })).toHaveCount(0);
    expect((await other.request.get(`/api${owned}`)).status()).toBe(404);
    expect((await other.request.get(`/api${owned}/download`)).status()).toBe(404);
    await other.goto(version);
    await other.getByRole("button",{ name: "Test with real data" }).click();
    const download = other.getByRole("link",{ name: "Download file" });
    await expect(download).toBeVisible({ timeout: 30_000 });
    const ownDownload = await download.getAttribute("href");
    expect((await other.request.get(ownDownload!)).status()).toBe(200);
    expect((await page.request.put(membership,{ headers,data: { roles: ["viewer"] } })).status()).toBe(200);
    await other.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
    await expect(download).toHaveCount(0);
    await expect(other.getByText(/no longer have access|permission/i).first()).toBeVisible();
    expect((await other.request.get(ownDownload!)).status()).toBe(403);
    expect((await other.goto(`${root}?state=ready`))?.status()).toBe(404);
  } finally { await ctx.close(); }
});

test("keyboard and pointer reorder the same document; formula, totals and removal survive undo", async ({ page },info) => {
  const { root } = await fixture(page);
  await create(page,root,"Column order");
  const canvas = page.getByRole("region",{ name: "Canvas" });
  const ordered = () => canvas.locator('th[data-column-id]').evaluateAll(headers => headers.map(h => h.getAttribute("data-column-id")));
  const start = await ordered();
  const handle = canvas.getByRole("button",{ name: "Column 1: Display name",exact: true });
  await handle.focus(); await handle.press("Alt+ArrowRight");
  const moved = [start[1],start[0],...start.slice(2)];
  await expect.poll(ordered).toEqual(moved);
  await page.getByRole("button",{ name: "Undo" }).click();
  await expect.poll(ordered).toEqual(start);
  if (info.project.name === "desktop") {
    const from = (await handle.boundingBox())!;
    const target = (await canvas.getByRole("button",{ name: "Column 2: Username",exact: true }).boundingBox())!;
    await page.mouse.move(from.x + from.width / 2,from.y + from.height / 2); await page.mouse.down();
    await page.mouse.move(target.x + target.width * 0.8,target.y + target.height / 2,{ steps: 12 }); await page.mouse.up();
  } else {
    await handle.click();
    await pane(page, "Settings", async () => {
      await page.getByRole("button", { name: "Column actions" }).click();
      await page.getByRole("menuitem", { name: "Move column right" }).click();
    });
  }
  await expect.poll(ordered).toEqual(moved);
  await expect(page.getByRole("heading",{ name: /^Saved · Revision [2-9]/ })).toBeVisible();
  await pane(page,"Data",async () => { await page.getByRole("button",{ name: "Add formula" }).click(); });
  await pane(page,"Settings",async () => {
    await page.getByRole("textbox",{ name: "Formula", exact: true }).fill("1");
    await page.getByLabel("Column total").selectOption("count");
    await page.getByRole("button",{ name: "Column actions" }).click();
    await page.getByRole("menuitem",{ name: "Remove column" }).click();
    await expect(page.getByRole("menuitem",{ name: "Remove column" })).toHaveCount(0);
    await expect(page.getByLabel("Template name",{ exact: true })).toBeFocused();
  });
  await expect(canvas.locator("th[data-column-id]")).toHaveCount(4);
  await page.getByRole("button",{ name: "Undo" }).click();
  await expect(canvas.locator("th[data-column-id]")).toHaveCount(5);
  await canvas.getByRole("combobox", { name: "Group by a field" }).selectOption("active");
  await canvas.getByRole("button",{ name: "Report settings" }).click();
  await pane(page,"Settings",async () => {
    await expect(page.getByLabel("Group 1", { exact: true })).toHaveValue("active");
    await page.getByRole("switch",{ name: "Grand total" }).click();
    await page.getByLabel("Report title",{ exact: true }).fill("Roster for {param.region}");
  });
  await page.getByLabel("region",{ exact: true }).fill("West");
  await page.getByRole("button",{ name: "Preview sample" }).click();
  await expect(page.getByRole("region",{ name: "Sample preview" })).toContainText("Sample total");
  await expect(page.getByRole("region",{ name: "Sample preview" })).toContainText("Roster for West");
});

test("automatic preview coalesces edits at 400ms and preserves the 800ms save", async ({ page }) => {
  const { root } = await fixture(page);
  const version = await create(page,root,"Preview timing");
  await page.getByRole("button",{ name: "Preview sample" }).click();
  await expect(page.getByRole("region",{ name: "Sample preview" })).toBeVisible();
  await page.getByRole("region",{ name: "Canvas" }).getByRole("button",{ name: /Display name/ }).first().click();
  const settings = page.getByRole("button",{ name: "Settings",exact: true });
  if (await settings.isVisible()) await settings.click();
  const heading = page.getByLabel("Column heading");
  await expect(heading).toBeVisible();
  const start = new Date();
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 2500));

  const requests: string[] = [];
  page.on("request", request => {
    const target = new URL(request.url()).pathname;
    if (target === `/api${version}/preview` || (target === `/api${version}` && request.method() === "PATCH")) {
      const spec = request.postDataJSON().spec;
      if (spec) requests.push(`${request.method()} ${spec.columns[0].header}`);
    }
  });
  await heading.fill("First");
  await page.clock.runFor(300);
  await heading.fill("Latest");
  await page.clock.runFor(399);
  expect(requests).toEqual([]);
  await page.clock.runFor(1);
  await expect.poll(() => requests).toEqual(["POST Latest"]);
  await page.clock.runFor(399);
  expect(requests).toEqual(["POST Latest"]);
  await page.clock.runFor(1);
  await expect.poll(() => requests).toEqual(["POST Latest","PATCH Latest"]);
});

function latch() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}

async function dashboardLink(page: Page) {
  const link = page.getByRole("link",{ name: "Dashboard",exact: true }).last();
  if (!await link.isVisible()) await page.getByRole("button",{ name: "Open navigation" }).click();
  return page.getByRole("link",{ name: "Dashboard",exact: true }).filter({ visible: true }).last();
}

test("review lifecycle: a parameter edit wins over an explicit preview awaiting a save", async ({ page }) => {
  const { root } = await fixture(page);
  const version = await create(page,root,"Delayed preview");
  await pane(page,"Settings",async () => page.getByLabel("Report title",{ exact: true }).fill("Region {param.region}"));
  const param = page.getByLabel("region",{ exact: true });
  await param.fill("Old");
  const save = latch(), started = latch();
  await page.route(`**/api${version}`, async route => {
    if (route.request().method() !== "PATCH") return route.continue();
    started.release(); await save.wait; await route.continue();
  });
  await headingEdit(page,"Member");
  try {
    await page.getByRole("button",{ name: "Preview sample" }).click();
    await started.wait;
    await param.fill("Latest");
    await expect(page.getByRole("region",{ name: "Sample preview" })).toContainText("Region Latest");
  } finally { save.release(); }
  await expect(page.getByRole("button",{ name: "Preview sample" })).toBeEnabled();
  await expect(page.getByRole("region",{ name: "Sample preview" })).toContainText("Region Latest");
});

test("review lifecycle: restored edit access saves retained changes before activation", async ({ page,browser }) => {
  const { root,space,headers } = await fixture(page);
  const version = await create(page,root,"Restore editor");
  const viewer = (await (await page.request.get("/api/users?q=viewer%40example.com")).json()).items[0];
  const newRole = await page.request.post("/api/roles",{ headers,data: { name: `Report reader ${crypto.randomUUID().slice(0,8)}`,permissions: ["report.view"] } });
  expect(newRole.status()).toBe(201);
  const reader = (await newRole.json()).id;
  const grant = async (role: string) => expect((await page.request.put(`/api/spaces/${space}/members/${viewer.id}`,{ headers,data: { roles: [role] } })).status()).toBe(200);
  await grant("demo_report_editor");
  const ctx = await browser.newContext({ baseURL: new URL(page.url()).origin,viewport: page.viewportSize(),storageState: { cookies: [],origins: [] } });
  const other = await ctx.newPage();
  try {
    await signIn(other,"viewer"); await other.waitForURL(u => u.pathname === "/");
    await other.goto(version);
    await expect(other.getByRole("button",{ name: "Activate version" })).toBeVisible();
    await other.getByRole("region",{ name: "Canvas" }).getByRole("button",{ name: /Display name/ }).first().click();
    const settings = other.getByRole("button",{ name: "Settings",exact: true });
    if (await settings.isVisible()) await settings.click();
    const now = new Date();
    await other.clock.install({ time: now }); await other.clock.pauseAt(new Date(now.getTime()+1500));
    await other.getByLabel("Column heading").fill("Retained heading");
    await grant(reader);
    await other.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
    await expect.poll(async () => {
      await other.clock.runFor(10);
      return other.getByText("This version is now read-only",{ exact: false }).count();
    }).toBe(1);
    await grant("demo_report_editor");
    await other.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
    await other.clock.resume();
    if (await other.getByRole("dialog",{ name: "Settings" }).isVisible()) await other.keyboard.press("Escape");
    await other.getByRole("button",{ name: "Activate version" }).click();
    await expect(other.getByRole("button",{ name: "Activate version" })).toHaveCount(0);
    expect((await (await page.request.get(`/api${version}`)).json()).spec.columns[0].header).toBe("Retained heading");
  } finally { await ctx.close(); }
});

test("review lifecycle: dirty preview holds navigation until the save acknowledges", async ({ page }) => {
  const { root } = await fixture(page);
  const version = await create(page,root,"Guarded preview");
  const started = latch(), release = latch();
  await page.route(`**/api${version}`,async route => {
    if (route.request().method() !== "PATCH") return route.continue();
    started.release(); await release.wait; await route.continue().catch(() => {});
  });
  try {
    await headingEdit(page,"Still local");
    await page.getByRole("button",{ name: "Preview sample" }).click(); await started.wait;
    await (await dashboardLink(page)).click();
    await expect(page.getByRole("heading",{ name: "Leave without saving" })).toBeVisible({ timeout: 3000 });
  } finally { release.release(); }
});

test("review lifecycle: a file response cannot navigate after leaving its designer", async ({ page }) => {
  const { root } = await fixture(page);
  const version = await create(page,root,"Late file");
  const started = latch(), release = latch();
  await page.route(`**/api${version}/sample`,async route => {
    const response = await route.fetch(); started.release(); await release.wait;
    await route.fulfill({ response });
  });
  try {
    await page.getByRole("button",{ name: "Test with real data" }).click(); await started.wait;
    await (await dashboardLink(page)).click();
    await page.waitForURL(u => u.pathname === "/");
    const received = page.waitForResponse(r => r.url().endsWith(`${version}/sample`));
    release.release(); await received;
    await expect(page.getByRole("heading",{ name: "Dashboard",exact: true })).toBeVisible();
    await settleAnimations(page);
    expect(new URL(page.url()).pathname).toBe("/");
  } finally { release.release(); }
});

test("review lifecycle: parameter errors stay correctable and removing the last token clears hidden errors", async ({ page }) => {
  const { root } = await fixture(page);
  await create(page,root,"Recover parameter");
  const title = page.getByLabel("Report title",{ exact: true });
  await pane(page,"Settings",async () => title.fill("For {param.region}"));
  const field = page.getByLabel("region",{ exact: true });
  await field.fill("x".repeat(10_001));
  await expect(field).toBeEnabled();
  await expect(field).toHaveAttribute("aria-invalid","true");
  await field.fill("West");
  const preview = page.getByRole("region",{ name: "Sample preview" });
  await expect(preview).toContainText("For West");
  await page.getByText("Advanced parameter values",{ exact: true }).click();
  const json = page.getByLabel("Parameter JSON");
  await json.fill('{"region":{"toString":null}}');
  await expect(field).toHaveValue("");
  await expect(field).toHaveAttribute("aria-invalid","true");
  await expect(json).toBeEditable();
  await field.fill("North");
  await expect(preview).toContainText("For North");
  await json.fill('{"region":[{"toString":null}]}');
  await json.fill('{"region":"East"}');
  await expect(preview).toContainText("For East");
  await json.fill("{");
  await pane(page,"Settings",async () => title.fill("New roster"));
  await expect(field).toHaveCount(0);
  await expect(preview).toContainText("New roster");
  await page.getByRole("button",{ name: "Preview sample" }).click();
  await expect(preview).toContainText("New roster");
  await page.getByRole("button",{ name: "Test with real data" }).click();
  await expect(page.getByRole("link",{ name: "Download file" })).toBeVisible({ timeout: 30_000 });
});

test("review lifecycle: the global entry and current scope find a grant beyond the first 100 spaces", async ({ page,browser }) => {
  test.setTimeout(90_000);
  const { space,headers } = await fixture(page);
  await page.goto("/");
  const existing = (await (await page.request.get("/api/spaces?q=AA%20Report%20scope&pageSize=100")).json()).total;
  for (let i = existing; i < 100; i++) {
    await createSpace(page, headers, "nav", `AA Report scope ${i}`);
  }
  const admin = (await (await page.request.get("/api/users?q=admin%40example.com")).json()).items.find((u: { username: string }) => u.username === "admin");
  const member = `/api/spaces/${space}/members/${admin.id}`;
  expect((await page.request.put(member,{ headers,data: { roles: ["demo_report_editor"] } })).status()).toBe(200);
  const ctx = await browser.newContext({ baseURL: new URL(page.url()).origin,viewport: page.viewportSize(),storageState: { cookies: [],origins: [] } });
  const other = await ctx.newPage();
  try {
    await signIn(other,"admin"); await other.waitForURL(u => u.pathname === "/");
    const first = await (await other.request.get("/api/spaces?pageSize=100")).json();
    expect(first.items).toHaveLength(100);
    expect(first.items.every((s: { can: string[] }) => !s.can.includes("report.view"))).toBe(true);
    await other.goto("/reports");
    await expect(other).toHaveURL(new RegExp(`/spaces/${space}/reports$`));
    const openMenu = other.getByRole("button",{ name: "Open navigation" });
    if (await openMenu.isVisible()) await openMenu.click();
    await expect(other.getByRole("link",{ name: "Reports",exact: true }).filter({ visible: true }).first()).toHaveAttribute("href",`/spaces/${space}/reports`);
    await other.goto("/reports");
    await expect(other).toHaveURL(new RegExp(`/spaces/${space}/reports$`));
  } finally {
    await ctx.close();
    await page.request.delete(member,{ headers });
  }
});
