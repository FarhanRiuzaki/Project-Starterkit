import { expect, test } from "@playwright/test";
import { AUTH_STATE } from "./global-setup";
import { csrfOf, expectNoHorizontalScroll, signIn } from "./helpers";

test.use({ storageState: AUTH_STATE, reducedMotion: "reduce" });

test("a catalog role keeps its identity across a membership, a rename and a workflow draft", async ({ page, isMobile }, info) => {
  if (isMobile) await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/roles");
  const headers = { "x-csrf-token": await csrfOf(page) };
  const prefix = `Roster coordinator ${info.project.name}`;
  const label = `${prefix} 16`;
  const fixtureRoles: string[] = [];
  const created = await page.request.post("/api/roles", { headers, data: { name: label } });
  expect(created.status()).toBe(201);
  const role = await created.json();
  const spaceResponse = await page.request.post("/api/spaces", { headers, data: { code: `catalog-${info.project.name}`, name: "Catalog access" } });
  expect(spaceResponse.status()).toBe(201);
  const space = await spaceResponse.json();
  const users = await page.request.get("/api/users?q=viewer%40example.com");
  const person = (await users.json()).items[0];
  const memberUrl = `/api/spaces/${space.id}/members/${person.id}`;
  expect((await page.request.put(memberUrl, { headers, data: { roles: ["viewer"] } })).status()).toBe(200);

  try {
    for (let i = 1; i <= 15; i++) {
      const response = await page.request.post("/api/roles", { headers, data: { name: `${prefix} ${String(i).padStart(2, "0")}` } });
      expect(response.status()).toBe(201);
      fixtureRoles.push((await response.json()).id);
    }
    await page.goto(`/spaces/${space.id}/members`);
    await expect(page.locator('[data-slot="page-scope"]')).toHaveText("Space: Catalog access");
    await expect(page.getByRole("grid", { name: /role matrix/i })).toHaveCount(0);
    const menu = page.getByRole("button", { name: `Actions for ${person.name} (${person.username})` });
    await menu.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "Change roles" }).click();
    const dialog = page.getByRole("dialog", { name: `Change roles for ${person.name}` });
    const search = dialog.getByRole("searchbox", { name: "Search roles" });
    await search.fill("No such roster role");
    await expect(dialog.getByText("No roles match. Try another name.")).toBeVisible();
    const searchRequest = page.waitForRequest((request) => {
      const url = new URL(request.url());
      return url.pathname === `/api/spaces/${space.id}/roles` && url.searchParams.get("q") === prefix;
    });
    await search.fill(prefix);
    const optionsUrl = new URL((await searchRequest).url());
    expect(optionsUrl.searchParams.get("page")).toBe("1");
    expect(optionsUrl.searchParams.get("sort")).toBe("name");
    await expect(dialog.getByRole("checkbox", { name: `${prefix} 01`, exact: true })).toBeVisible();
    const secondPage = page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === `/api/spaces/${space.id}/roles` && url.searchParams.get("q") === prefix && url.searchParams.get("page") === "2";
    });
    await dialog.getByRole("navigation", { name: "Roles pages" }).getByRole("button", { name: "Next page" }).click();
    expect((await secondPage).status()).toBe(200);
    const checkbox = dialog.getByRole("checkbox", { name: label, exact: true });
    await checkbox.focus();
    await page.keyboard.press("Space");
    await expect(checkbox).toBeChecked();
    await search.fill("Space viewer");
    await expect(dialog.getByRole("checkbox", { name: "Space viewer", exact: true })).toBeChecked();
    await expectNoHorizontalScroll(page);
    await dialog.getByRole("button", { name: "Save roles" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(menu).toBeFocused();
    const saved = (await (await page.request.get(`/api/spaces/${space.id}/members?q=${person.username}`)).json()).items[0];
    expect(saved.roles).toEqual(expect.arrayContaining(["viewer", role.key]));
    await expect(page.getByRole("table", { name: "Members" }).getByText(label, { exact: true })).toBeVisible();

    const renamed = `Roster reviewer ${info.project.name}`;
    expect((await page.request.patch(`/api/roles/${role.id}`, { headers, data: { name: renamed } })).status()).toBe(200);
    await page.reload();
    await expect(page.getByText(renamed, { exact: true })).toBeVisible();
    expect((await (await page.request.get(`/api/spaces/${space.id}/members?q=${person.username}`)).json()).items[0].roles).toContain(role.key);
    await menu.click();
    await page.getByRole("menuitem", { name: "Change roles" }).click();
    await search.fill(renamed);
    await expect(dialog.getByRole("checkbox", { name: renamed, exact: true })).toBeChecked();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(menu).toBeFocused();

    const draftResponse = await page.request.post("/api/workflows", { headers, data: { spec: { name: `Catalog review ${info.project.name}`, levels: [
      { name: "Roster review", groups: [{ roles: ["space:checker"], users: [], need: { kind: "any" } }] },
    ] } } });
    expect(draftResponse.status()).toBe(201);
    const workflow = await draftResponse.json();
    await page.goto(`/workflows/${workflow.id}`);
    await page.getByRole("button", { name: "Edit level 1" }).click();
    await expect(page.getByRole("button", { name: "Done", exact: true })).toBeFocused();
    const picker = page.getByRole("combobox", { name: /group 1: approvers/ });
    await picker.fill(renamed);
    const scoped = page.getByRole("option", { name: `${renamed} In a space`, exact: true });
    await expect(scoped).toBeVisible();
    if (await scoped.getAttribute("aria-selected") !== "true") await picker.press("ArrowDown");
    await expect(scoped).toHaveAttribute("aria-selected", "true");
    await picker.press("Enter");
    await expect(page.getByRole("button", { name: `Remove ${renamed} in the space` })).toBeVisible();
    await picker.press("Escape");
    await expect.poll(async () => (await (await page.request.get(`/api/workflows/${workflow.id}`)).json()).open.spec.levels[0].groups[0].roles).toContain(`space:${role.key}`);
    await expectNoHorizontalScroll(page);
    await page.screenshot({ path: info.outputPath("workflow-role-picker.png") });

    const currentName = `Roster lead ${info.project.name}`;
    expect((await page.request.patch(`/api/roles/${role.id}`, { headers, data: { name: currentName } })).status()).toBe(200);
    await page.reload();
    await expect(page.getByText(`${currentName} in the space`, { exact: true })).toBeVisible();
    expect((await (await page.request.get(`/api/workflows/${workflow.id}`)).json()).open.spec.levels[0].groups[0].roles).toContain(`space:${role.key}`);

    await page.goto(`/spaces/${space.id}/members`);
    await menu.click();
    await page.getByRole("menuitem", { name: "Remove from space" }).click();
    const remove = page.getByRole("dialog", { name: `Remove ${person.name} from Catalog access?` });
    await remove.getByRole("button", { name: "Remove from space" }).click();
    await expect(remove).toHaveCount(0);
    await expect(menu).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Actions for/ }).first()).toBeFocused();
  } finally {
    const removed = await page.request.delete(memberUrl, { headers });
    expect([200, 204, 404]).toContain(removed.status());
    for (const id of fixtureRoles) expect((await page.request.delete(`/api/roles/${id}`, { headers })).status()).toBe(200);
  }
});

test("role scopes and impact are visible before saving and the locked role explains its restriction", async ({ page, isMobile }, info) => {
  if (isMobile) await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/roles");
  const headers = { "x-csrf-token": await csrfOf(page) };
  const switcherSpace = await page.request.post("/api/spaces", { headers, data: {
    code: `impact-switcher-${info.project.name}`, name: "Space for switcher",
  } });
  expect(switcherSpace.status()).toBe(201);
  const response = await page.request.post("/api/roles", { headers, data: { name: `Impact role ${info.project.name}` } });
  expect(response.status()).toBe(201);
  const role = await response.json();
  await page.goto(`/roles/${role.id}`);
  await expect(page.getByRole("heading", { name: "In the app", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "In a space", exact: true })).toBeVisible();
  await page.getByRole("checkbox", { name: "Manage member", exact: true }).click();
  let releasePreview!: () => void;
  const holdPreview = new Promise<void>((resolve) => { releasePreview = resolve; });
  await page.route(`**/api/roles/${role.id}/impact`, async (route) => {
    await holdPreview;
    await route.continue();
  }, { times: 1 });
  await page.getByRole("button", { name: "Save permissions", exact: true }).click();
  const confirm = page.getByRole("dialog", { name: /Save permissions for Impact role/ });
  try {
    await expect(confirm.getByText("Checking role impact…")).toBeVisible();
    await expect(confirm.getByRole("button", { name: "Save permissions", exact: true })).toBeDisabled();
  } finally {
    releasePreview();
  }
  await expect(confirm.getByText(/0 space memberships across 0 spaces/)).toBeVisible();
  await expect(confirm.getByText("Adds Manage members (in a space)", { exact: true })).toBeVisible();
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: info.outputPath("role-impact.png") });
  await confirm.getByRole("button", { name: "Save permissions", exact: true }).click();
  await expect(confirm).toHaveCount(0);
  expect((await (await page.request.get(`/api/roles/${role.id}`)).json()).permissions).toContain("member.manage");

  if (isMobile) await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("button", { name: /switch space/ }).click();
  await page.getByRole("menuitem", { name: "Create space" }).click();
  const create = page.getByRole("dialog", { name: "Create space", exact: true });
  await expect(create.getByText(/you become the first member who can manage access/i)).toBeVisible();
  await create.getByRole("textbox", { name: "Code" }).fill(`impact-${info.project.name}`);
  await create.getByRole("textbox", { name: "Name" }).fill("Impact access");
  await create.getByRole("button", { name: "Create space", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Members", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add member", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add a member to Impact access" });
  await add.getByRole("searchbox", { name: "Search roles" }).fill("Superadmin");
  const locked = add.getByRole("checkbox", { name: "Superadmin", exact: true });
  await expect(locked).toHaveAttribute("aria-readonly", "true");
  await expect(locked).toHaveAccessibleDescription("This role is locked.");
  await expect(add.getByText("This role is locked.", { exact: true }).and(add.locator('[aria-hidden="true"]'))).toBeVisible();
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: info.outputPath("blocked-role.png") });
  await add.getByRole("button", { name: "Cancel" }).click();
  const own = await (await page.request.get("/api/me")).json();
  const id = new URL(page.url()).pathname.split("/")[2];
  expect((await page.request.put(`/api/spaces/${id}/members/${own.id}`, { headers, data: { roles: [role.key] } })).status()).toBe(200);

  await page.goto(`/roles/${role.id}`);
  await expect(page.locator('[data-slot="page-header"]')).toContainText("1 space membership across 1 space");
  await page.getByRole("checkbox", { name: "Manage member", exact: true }).click();
  await page.getByRole("button", { name: "Save permissions", exact: true }).click();
  await expect(confirm.getByText("1 space membership across 1 space")).toBeVisible();
  await expect(confirm.getByText("Removes Manage members (in a space)", { exact: true })).toBeVisible();
  await expect(confirm.getByText("Give another active member permission to manage members before saving this change.")).toBeVisible();
  await expect(confirm.getByRole("button", { name: "Save permissions", exact: true })).toBeDisabled();
  await page.screenshot({ path: info.outputPath("blocked-impact.png") });
});

test("a denied members refetch removes the former scope and member data", async ({ browser, page, baseURL, isMobile }, info) => {
  await page.goto("/roles");
  const headers = { "x-csrf-token": await csrfOf(page) };
  const users = (await (await page.request.get("/api/users?q=viewer%40example.com")).json()).items;
  const label = `Revoked scope ${info.project.name}`;
  const created = await page.request.post("/api/spaces", { headers, data: { code: `revoked-${info.project.name}`, name: label } });
  expect(created.status()).toBe(201);
  const space = await created.json();
  const member = `/api/spaces/${space.id}/members/${users[0].id}`;
  expect((await page.request.put(member, { headers, data: { roles: ["viewer"] } })).status()).toBe(200);

  const context = await browser.newContext({
    baseURL, storageState: { cookies: [], origins: [] },
    viewport: isMobile ? { width: 360, height: 800 } : info.project.use.viewport ?? undefined,
  });
  try {
    const viewer = await context.newPage();
    await signIn(viewer, "viewer@example.com");
    await viewer.waitForURL("/");
    await viewer.goto(`/spaces/${space.id}/members`);
    await expect(viewer.locator('[data-slot="page-scope"]')).toHaveText(`Space: ${label}`);
    await expect(viewer.getByRole("link", { name: "Roles", exact: true })).toHaveCount(0);
    expect((await page.request.delete(member, { headers })).status()).toBe(200);
    await viewer.getByRole("textbox", { name: "Search members" }).fill("Viewer");
    await expect(viewer.getByRole("heading", { name: "Page not found", exact: true })).toBeVisible();
    await expect(viewer.locator('[data-slot="page-scope"]')).toHaveCount(0);
    await expect(viewer.getByRole("table", { name: "Members" })).toHaveCount(0);
    await expect(viewer.getByText(label, { exact: true })).toHaveCount(0);
  } finally {
    await context.close();
    const removed = await page.request.delete(member, { headers });
    expect([200, 204, 404]).toContain(removed.status());
  }
});

for (const restore of [false, true]) test(`a denied role search hides the roster until fresh access is confirmed (restore: ${restore})`, async ({ browser, page, baseURL, isMobile }, info) => {
  await page.goto("/roles");
  const headers = { "x-csrf-token": await csrfOf(page) };
  const users = (await (await page.request.get("/api/users?q=apple%40example.com")).json()).items;
  const manager = users[0];
  const owner = await (await page.request.get("/api/me")).json();
  const label = `Role search scope ${info.project.name} ${restore}`;
  const created = await page.request.post("/api/spaces", { headers, data: { code: `role-search-${info.project.name}-${restore}`, name: label } });
  expect(created.status()).toBe(201);
  const space = await created.json();
  const path = `/spaces/${space.id}/members`;
  const member = `/api${path}/${manager.id}`;
  expect((await page.request.put(member, { headers, data: { roles: ["space_admin"] } })).status()).toBe(200);

  const context = await browser.newContext({
    baseURL, storageState: { cookies: [], origins: [] },
    viewport: isMobile ? { width: 360, height: 800 } : info.project.use.viewport ?? undefined,
  });
  let release!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  let releaseDetail!: () => void, releaseMembers!: () => void;
  const detailHold = new Promise<void>(resolve => { releaseDetail = resolve; });
  const membersHold = new Promise<void>(resolve => { releaseMembers = resolve; });
  try {
    const viewer = await context.newPage();
    await viewer.goto("/api/auth/oauth/apple");
    await viewer.waitForURL("/");
    await viewer.goto(path);
    await expect(viewer.locator('[data-slot="page-scope"]')).toHaveText(`Space: ${label}`);
    await viewer.getByRole("button", { name: `Actions for ${owner.name} (${owner.username})` }).click();
    await viewer.getByRole("menuitem", { name: "Change roles" }).click();
    const dialog = viewer.getByRole("dialog", { name: `Change roles for ${owner.name}` });
    // Prior scenarios may grow the catalog beyond one page; selected roles remain searchable.
    await dialog.getByRole("searchbox", { name: "Search roles" }).fill("Space admin");
    await expect(dialog.getByRole("checkbox", { name: "Space admin", exact: true })).toBeChecked();

    // Let the catalog be the first response to report revocation. Keep the other browser reads in flight.
    const related = [path, `/api${path}`, `/api/spaces/${space.id}`, "/api/spaces"];
    const refreshed = new Set<string>();
    await viewer.route((url) => related.includes(url.pathname), async (route) => {
      refreshed.add(new URL(route.request().url()).pathname);
      if (route.request().url().includes(`/api/spaces/${space.id}/members`)) await membersHold;
      else if (new URL(route.request().url()).pathname === `/api/spaces/${space.id}`) await detailHold;
      else await hold;
      await route.continue();
    });
    expect((await page.request.delete(member, { headers })).status()).toBe(200);
    const denied = viewer.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === `/api/spaces/${space.id}/roles` && url.searchParams.get("q") === "Space viewer";
    });
    const refreshedList = viewer.waitForResponse((response) => new URL(response.url()).pathname === "/api/spaces");
    await dialog.getByRole("searchbox", { name: "Search roles" }).fill("Space viewer");
    expect((await denied).status()).toBe(403);
    await expect(dialog).toHaveCount(0);
    await expect(viewer.getByRole("heading", { name: "Page not found", exact: true })).toBeVisible();
    await expect(viewer.locator('[data-slot="page-scope"]')).toHaveCount(0);
    await expect(viewer.getByRole("table", { name: "Members" })).toHaveCount(0);
    await expect(viewer.getByRole("main").getByText(owner.name, { exact: true })).toHaveCount(0);
    await expect.poll(() => [...refreshed].sort()).toEqual(related.sort());
    if (restore) {
      expect((await page.request.put(member, { headers, data: { roles: ["space_admin"] } })).status()).toBe(200);
      const detailRead = viewer.waitForResponse(response => new URL(response.url()).pathname === `/api/spaces/${space.id}`);
      releaseDetail();
      expect((await detailRead).status()).toBe(200);
      await expect(viewer.getByRole("heading", { name: "Page not found", exact: true })).toBeVisible();
      await expect(viewer.getByRole("table", { name: "Members" })).toHaveCount(0);
      await expect(dialog).toHaveCount(0);
      const membersRead = viewer.waitForResponse(response => new URL(response.url()).pathname === `/api${path}`);
      releaseMembers();
      expect((await membersRead).status()).toBe(200);
      await expect(viewer.getByRole("table", { name: "Members" })).toBeVisible();
      await expect(viewer.getByRole("main").getByText(owner.name, { exact: true })).toBeVisible();
      await expect(dialog).toHaveCount(0);
    } else {
      releaseDetail();
      releaseMembers();
    }
    release();
    expect((await refreshedList).status()).toBe(200);
    if (!restore) await expect(viewer.getByText(label, { exact: true })).toHaveCount(0);
  } finally {
    release();
    releaseDetail();
    releaseMembers();
    await context.close();
    const removed = await page.request.delete(member, { headers });
    expect([200, 204, 404]).toContain(removed.status());
  }
});

test("a cached impact preview cannot authorize a reopened dialog while offline", async ({ page, context }, info) => {
  await page.goto("/roles");
  const headers = { "x-csrf-token": await csrfOf(page) };
  const created = await page.request.post("/api/roles", { headers, data: { name: `Paused impact ${info.project.name}` } });
  expect(created.status()).toBe(201);
  const role = await created.json();
  const previewPath = `/api/roles/${role.id}/impact`;
  let requests = 0;
  let secondBody: unknown;
  let release!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  await page.route(`**${previewPath}`, async (route) => {
    if (++requests === 2) {
      secondBody = route.request().postDataJSON();
      await hold;
    }
    await route.continue();
  });

  await page.goto(`/roles/${role.id}`);
  await page.getByRole("checkbox", { name: "Manage member", exact: true }).click();
  const open = page.getByRole("button", { name: "Save permissions", exact: true });
  await open.click();
  const dialog = page.getByRole("dialog", { name: /Save permissions for Paused impact/ });
  const confirm = dialog.getByRole("button", { name: "Save permissions", exact: true });
  await expect(dialog.getByText("0 space memberships across 0 spaces", { exact: true })).toBeVisible();
  await expect(confirm).toBeEnabled();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  const spaceResponse = await page.request.post("/api/spaces", { headers, data: { code: `paused-${info.project.name}`, name: "Paused impact space" } });
  expect(spaceResponse.status()).toBe(201);
  const space = await spaceResponse.json();
  const owner = await (await page.request.get("/api/me")).json();
  expect((await page.request.put(`/api/spaces/${space.id}/members/${owner.id}`, { headers, data: { roles: ["space_admin", role.key] } })).status()).toBe(200);

  try {
    await context.setOffline(true);
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
    await open.click();
    await expect(confirm).toBeDisabled();
    await expect(dialog.getByText("Reconnect to check role impact before saving.")).toBeVisible();
    await expect(dialog.getByText("0 space memberships across 0 spaces", { exact: true })).toHaveCount(0);
    expect(requests).toBe(1);

    await context.setOffline(false);
    await expect.poll(() => requests).toBe(2);
    expect(secondBody).toEqual({ add: ["member.manage"], remove: [] });
    await expect(confirm).toBeDisabled();
    release();
    await expect(dialog.getByText("1 space membership across 1 space", { exact: true })).toBeVisible();
    await expect(confirm).toBeEnabled();
    await confirm.click();
    await expect(dialog).toHaveCount(0);
    expect((await (await page.request.get(`/api/roles/${role.id}`)).json()).permissions).toContain("member.manage");
  } finally {
    release();
    await context.setOffline(false);
  }
});
