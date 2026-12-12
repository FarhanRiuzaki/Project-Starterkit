import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { AUTH_STATE } from "./global-setup";
import { csrfOf, demoIds, expectNoHorizontalScroll, settleAnimations, signIn, smallTouchTargets } from "./helpers";

test.use({ storageState: AUTH_STATE, reducedMotion: "reduce" });
const repo = path.resolve(import.meta.dirname, "../../../..");
const captures = path.join(repo, ".superpowers/scratch/shared-builders/d4");
const fixtures: { spaces: string[]; connectors: string[]; roles: string[] } = { spaces: [], connectors: [], roles: [] };
test.afterEach(() => {
  if (!URL.parse(process.env.E2E_DB ?? "")?.pathname.endsWith("_e2e")) throw Error("Isolated E2E database required");
  const cleanup = `const db=new Bun.SQL(process.env.E2E_DB), f=JSON.parse(process.env.MAPPING_FIXTURES);
    await db.begin(async tx=>{
      for(const id of f.spaces) {
        if(!(await tx\`select id from spaces where id=\${id} and code like 'map-%'\`).length) continue;
        await tx\`delete from connector_calls where space_id=\${id}\`;
        await tx\`delete from mapping_executions where space_id=\${id}\`;
        await tx\`delete from mappings where space_id=\${id}\`;
        await tx\`delete from spaces where id=\${id}\`;
      }
      for(const id of f.connectors) await tx\`delete from connectors where id=\${id} and name like 'Local mapping %'\`;
      for(const id of f.roles) await tx\`delete from roles where id=\${id} and name like 'Mapping reader %'\`;
    });await db.close();`;
  execFileSync("bun", ["-e", cleanup], { env: { ...process.env, MAPPING_FIXTURES: JSON.stringify(fixtures) } });
  fixtures.spaces.length = fixtures.connectors.length = fixtures.roles.length = 0;
});
async function provider() {
  const clientId = crypto.randomUUID(),
    clientSecret = crypto.randomUUID();
  const worker = spawn(
    "bun",
    [
      "-e",
      `import {fakeProvider} from "./apps/api/test/helpers/fake-provider";const p=fakeProvider({clientId:process.env.LOCAL_ID,clientSecret:process.env.LOCAL_SECRET,onToken:async()=>console.log("token"),onOperation:async()=>console.log("operation")});console.log(JSON.stringify({url:p.url,publicKey:p.publicKey,cert:p.cert}));`,
    ],
    { cwd: repo, env: { ...process.env, LOCAL_ID: clientId, LOCAL_SECRET: clientSecret }, stdio: ["ignore", "pipe", "inherit"] },
  );
  const lines = createInterface({ input: worker.stdout });
  const first = await once(lines, "line");
  const data = JSON.parse(first[0] as string) as { url: string; publicKey: string; cert: string };
  expect(new URL(data.url).hostname).toBe("localhost");
  let count = 0, tokens = 0;
  lines.on("line", (line) => {
    if (line === "operation") count++;
    if (line === "token") tokens++;
  });
  return { ...data, clientId, clientSecret, calls: () => count, tokens: () => tokens, stop: () => worker.kill() };
}
async function setup(page: Page, p: Awaited<ReturnType<typeof provider>>) {
  const tag = crypto.randomUUID().slice(0, 8),
    headers = { "x-csrf-token": await csrfOf(page) };
  async function post(url: string, data?: object) {
    const response = await page.request.post(url, { headers, data });
    expect(response.ok(), url + " HTTP " + response.status()).toBe(true);
    return response.json();
  }
  const space = (await post("/api/spaces", { name: "Member mappings", code: "map-" + tag })).id as string;
  fixtures.spaces.push(space);
  const name = "Local mapping " + tag;
  const dev = { baseUrl: p.url, host: "localhost", partnerId: "P", channelId: "C", verifyTls: true, tokenPath: "/oauth/token" };
  const operation = {
    key: "send",
    name: "Send member",
    method: "POST",
    path: "/ok",
    timeoutMs: 5000,
    request: [
      { name: "account", type: "string", required: true },
      { name: "tenant", type: "string", required: true },
      { name: "reference", type: "string", required: true },
    ],
    response: [],
    success: null,
    reference: null,
    masked: [],
    presets: { tenant: "Private fixture constant" },
    auto: { reference: { kind: "external_id" } },
  };
  const connector = (
    await post("/api/integrations/connectors", {
      spec: {
        name,
        active: "dev",
        profile: "sealed_hmac_v1",
        environments: { dev, prod: { ...dev, baseUrl: "" } },
        operations: [
          operation,
          {
            ...operation,
            key: "other",
            name: "Alternative",
            request: [
              { name: "other", required: true, type: "numeric" },
              { name: "flag", required: false, type: "boolean" },
            ],
            presets: {},
            auto: {},
          },
        ],
      },
    })
  ).id as string;
  fixtures.connectors.push(connector);
  const api = "/api/integrations/connectors/" + connector;
  expect(
    (
      await page.request.put(api + "/secrets", {
        headers,
        data: { environment: "dev", clientId: p.clientId, clientSecret: p.clientSecret, publicKey: p.publicKey, caBundle: p.cert },
      })
    ).ok(),
  ).toBe(true);
  const publish = async () => {
    await post(api + "/draft/submit");
    await post(api + "/review/approve", { override: true, comment: "Approve the local test fixture" });
  };
  await publish();
  return { space, name, headers, connector, post, publish, api, root: `/spaces/${space}/mappings` };
}
async function pane(page: Page, name: "Data" | "Settings", task: () => Promise<void>, opensConfirm = false) {
  const button = page.getByRole("button", { name, exact: true });
  const narrow = (page.viewportSize()?.width ?? 1440) < 1280;
  if (narrow) await button.click();
  await task();
  if (narrow && !opensConfirm) {
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name, exact: true })).toHaveCount(0);
  }
}
test("map a member, review the redacted payload, publish and send one development request", async ({
  page,
  context,
  baseURL,
  browser,
}, info) => {
  test.setTimeout(120_000);
  mkdirSync(captures, { recursive: true });
  const p = await provider();
  try {
    const f = await setup(page, p),
      ids = await demoIds(baseURL);
    expect(
      (
        await page.request.put(`/api/spaces/${f.space}/members/${ids.admin}`, {
          headers: f.headers,
          data: { roles: [ids.viewerRole] },
        })
      ).ok(),
    ).toBe(true);
    if (info.project.name === "mobile") await page.setViewportSize({ width: 360, height: 800 });
    await page.goto(f.root + "/bindings");
    await page.getByRole("button", { name: "New binding" }).click();
    await page.getByLabel("Published connector").selectOption(f.connector);
    for (const name of ["Send member", "Alternative", "Production"])
      await page.getByRole("checkbox", { name, exact: true }).click();
    await page.getByRole("button", { name: "Save binding" }).click();
    await expect(page.getByRole("dialog", { name: "Enable production operations?" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel", exact: true }).last().click();
    await page.getByRole("checkbox", { name: "Production", exact: true }).click();
    await page.getByRole("button", { name: "Save binding" }).click();
    await expect(page.getByRole("link", { name: f.name, exact: true })).toBeVisible();
    await settleAnimations(page);
    await page.screenshot({ path: path.join(captures, info.project.name + "-bindings.png") });
    await page.goto(f.root.replace(f.space, f.space.toUpperCase()) + "?q=Member");
    await page.waitForURL((u) => u.pathname === f.root && u.searchParams.get("q") === "Member");
    await page.getByRole("button", { name: "New mapping" }).click();
    await page.getByLabel("Mapping name").fill("Member directory");
    await page.getByLabel("Connector operation").selectOption({ label: f.name + " · Send member" });
    await page.getByRole("button", { name: "Create draft" }).click();
    const account = page.getByLabel("Source for account", { exact: true });
    await expect(account).toBeVisible();
    await expect(page.getByLabel("Source for tenant")).toHaveCount(0);
    await expect(page.getByLabel("Source for reference")).toHaveCount(0);
    const version = new URL(page.url()).pathname,
      mapping = version.split("/versions/")[0]!;
    await account.selectOption("name");
    const sample = page.getByLabel("Sample member");
    await sample.selectOption(ids.admin);
    const sampleName = await sample.locator("option:checked").innerText();
    const payload = page.getByRole("region", { name: "Redacted payload JSON" });
    await expect(payload).toContainText(sampleName);
    await sample.selectOption(ids.superadmin);
    await expect(payload).toContainText(await sample.locator("option:checked").innerText());

    await page.getByRole("button", { name: "Remove mapping for account" }).click();
    await account.selectOption("username");
    await page.getByRole("button", { name: "Refresh preview" }).click();
    await expect(page.getByRole("region", { name: "Redacted payload JSON" })).toContainText("••••");
    await expect(page.getByRole("region", { name: "Redacted payload JSON" })).not.toContainText("Private fixture constant");
    await payload.scrollIntoViewIfNeeded();
    await settleAnimations(page);
    await page.screenshot({ path: path.join(captures, info.project.name + "-preview.png") });
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), scheme === "dark");
      await page.evaluate(() => window.scrollTo(0, 0));
      await settleAnimations(page);
      await expectNoHorizontalScroll(page);
      await page.screenshot({ path: path.join(captures, info.project.name + "-" + scheme + "-editor.png") });
    }
    if (info.project.name === "mobile") expect(await smallTouchTargets(page)).toEqual([]);
    await account.selectOption("name");
    await expect(page.getByText(/Combined the values/)).toBeVisible();
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await pane(page, "Settings", async () => {
      await page.getByLabel("Transform", { exact: true }).selectOption("upper");
      await page.getByRole("button", { name: "Add transform" }).click();
      await expect(page.getByText("1. Uppercase")).toBeVisible();
    });
    await pane(page, "Settings", async () => {
      await page.getByLabel("Value source", { exact: true }).selectOption("lookup");
      await page.getByLabel("Source field", { exact: true }).selectOption("username");
      await page.getByRole("button", { name: "Add lookup row" }).click();
      await page.getByLabel("Row key", { exact: true }).fill("Example");
      await page.getByLabel("Row value", { exact: true }).fill("Mapped");
      await page.getByRole("button", { name: "Add fallback" }).click();
      await page.getByLabel("Fallback", { exact: true }).fill("Other");
    });
    await account.selectOption("name");
    const replace = page.getByRole("dialog", { name: "Replace lookup with a template?" });
    await expect(replace).toContainText("replaces the lookup result and fallback");
    await settleAnimations(page);
    await page.screenshot({ path: path.join(captures, info.project.name + "-lookup-confirm.png") });
    await replace.getByRole("button", { name: "Cancel" }).click();
    await account.selectOption("name");
    await replace.getByRole("button", { name: "Replace lookup", exact: true }).click();
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await pane(page, "Settings", async () => {
      await expect(page.getByLabel("Value source", { exact: true })).toHaveValue("lookup");
      await expect(page.getByLabel("Fallback", { exact: true })).toHaveValue("Other");
      await page.getByLabel("Value source", { exact: true }).selectOption("field");
      await page.getByLabel("Source field", { exact: true }).selectOption("username");
    });
    await pane(
      page,
      "Data",
      async () => {
        await page.getByLabel("Connector operation").selectOption({ label: f.name + " · Alternative" });
      },
      true,
    );
    const confirm = page.getByRole("dialog", { name: "Change connector operation?" });
    await expect(confirm).toContainText("Remove mapping for account");
    await confirm.getByRole("button", { name: "Cancel" }).click();
    if ((page.viewportSize()?.width ?? 1440) < 1280) {
      await expect(confirm).toHaveCount(0);
      const dataPane = page.getByRole("dialog", { name: "Data", exact: true });
      await expect(dataPane).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dataPane).toHaveCount(0);
    }
    await expect(account).toHaveValue("username");
    await pane(
      page,
      "Data",
      async () => {
        await page.getByLabel("Connector operation").selectOption({ label: f.name + " · Alternative" });
      },
      true,
    );
    await confirm.getByRole("button", { name: "Change operation", exact: true }).click();
    if ((page.viewportSize()?.width ?? 1440) < 1280) {
      await expect(confirm).toHaveCount(0);
      const dataPane = page.getByRole("dialog", { name: "Data", exact: true });
      await expect(dataPane).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dataPane).toHaveCount(0);
    }
    const otherField = page.getByLabel("Source for other", { exact: true });
    await otherField.selectOption("name");
    await page.getByLabel("Source for flag", { exact: true }).selectOption("name");
    await expect(page.getByText(/Supply a number for this target/)).toBeVisible();
    await expect(page.getByText(/Choose a value matching the declared target type/)).toBeVisible();
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    await undo.click();
    await undo.click();
    await expect(otherField).toHaveValue("");
    await undo.click();
    await expect(account).toHaveValue("username");
    await page.getByRole("radio", { name: "Map", exact: true }).click();
    await expect(page.getByRole("region", { name: "Field mapping canvas" })).toBeVisible();
    const canvas = page.getByRole("region", { name: "Field mapping canvas" });
    if (info.project.name === "desktop")
      await expect
        .poll(() =>
          canvas.evaluate((el) => {
            const bounds = el.querySelector(".field-map")!.getBoundingClientRect();
            const targets = el.querySelector(".react-flow__node[data-id=targets]")!.getBoundingClientRect();
            return targets.right <= bounds.right && targets.left >= bounds.left;
          }),
        )
        .toBe(true);
    await settleAnimations(page);
    await page.screenshot({ path: path.join(captures, info.project.name + "-graph.png") });
    if (info.project.name === "desktop") {
      await canvas.getByRole("button", { name: "Use Display name", exact: true }).press("Enter");
      await canvas.getByRole("button", { name: "Select account", exact: true }).press("Enter");
      await expect(page.getByText(/Combined the values/)).toBeVisible();
      await page.getByRole("button", { name: "Undo", exact: true }).press("Enter");
    }
    const listView = page.getByRole("radio", { name: "List", exact: true });
    if (info.project.name === "mobile") await listView.tap();
    else await listView.click();
    await expect(account).toHaveValue("username");
    expect(p.calls()).toBe(0);
    await page.getByRole("button", { name: "Submit for review" }).click();
    const approve = page.getByRole("button", { name: "Publish by override" });
    await expect(approve).toBeDisabled();
    await page.getByLabel("Reason for the override").fill("Reviewed the masked member sample");
    await approve.click();
    const send = page.getByRole("button", { name: "Send test request", exact: true });
    await expect(send).toBeEnabled();
    await expect(page.getByText(/in Development\./)).toContainText(f.name);
    expect(p.calls()).toBe(0);
    const keys: string[] = [];
    await page.route("**/versions/*/test", async (route) => {
      keys.push(route.request().postDataJSON().idempotencyKey);
      if (keys.length === 1) {
        await route.fetch();
        await route.abort("failed");
      } else {
        await new Promise((resolve) => setTimeout(resolve, 300));
        await route.continue();
      }
    });
    await send.click();
    const check = page.getByRole("button", { name: "Check test request" });
    await expect(check).toBeVisible();
    const roster = "**/members?*";
    await page.route(roster, (route) =>
      route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "Roster temporarily unavailable." } } }),
    );
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(page.getByText("Roster temporarily unavailable.")).toBeVisible();
    await expect(sample).toHaveValue(ids.superadmin);
    await page.unroute(roster);
    await page.reload();
    await page.getByLabel("Sample member").selectOption(ids.superadmin);
    await expect(check).toBeVisible();
    expect(keys).toHaveLength(1);
    await check.click();
    await expect(check.or(send)).toHaveAttribute("aria-busy", "true");
    await expect(page.getByRole("heading", { name: "Mapping execution", exact: true })).toBeVisible();
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    const evidence = page.getByRole("link", { name: "View call evidence" });
    await expect(evidence).toBeVisible({ timeout: 25000 });
    expect(p.calls()).toBe(1);
    expect(p.tokens()).toBe(1);
    const executionPath = new URL(page.url()).pathname;
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await evidence.click();
    await expect(page.getByRole("dialog")).toContainText("Request (masked)");
    await expect(page.getByRole("dialog")).toContainText("••••");
    await settleAnimations(page);
    await expect(page.getByRole("heading", { name: "Mapping execution", exact: true })).toHaveCount(0);
    await page.screenshot({ path: path.join(captures, info.project.name + "-evidence.png") });
    const other = (await f.post("/api/spaces", { name: "Other mapping space", code: "map-" + crypto.randomUUID().slice(0, 8) }))
      .id as string;
    fixtures.spaces.push(other);
    await page.goto(mapping.replace(f.space, other));
    await expect(page.getByText(/Mapping access is unavailable/)).toBeVisible();
    await f.post(f.api + "/draft");
    await f.publish();
    await page.goto(version);
    await expect(page.getByText(/pinned connector operation is unavailable/)).toBeVisible();
    await expect(send).toHaveCount(0);
    await page.goto(mapping);
    await page.getByRole("button", { name: "Create draft" }).click();
    await expect(page.getByRole("heading", { name: "Member directory" })).toBeVisible();
    await page.waitForURL((u) => u.pathname.includes("/versions/") && u.pathname !== version);
    const draftUrl = new URL(page.url()).pathname;
    await pane(
      page,
      "Data",
      async () => {
        await page.getByLabel("Connector operation").selectOption({ label: f.name + " · Send member" });
      },
      true,
    );
    await page.getByRole("button", { name: "Change operation", exact: true }).click();
    if ((page.viewportSize()?.width ?? 1440) < 1280) {
      await expect(confirm).toHaveCount(0);
      const dataPane = page.getByRole("dialog", { name: "Data", exact: true });
      await expect(dataPane).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dataPane).toHaveCount(0);
    }
    await expect(page.getByRole("status").filter({ hasText: "Saved · Revision 2" })).toBeVisible();
    const tab = await context.newPage();
    const directory = path.resolve(repo, "apps/web", process.env.NEXT_DIST_DIR ?? ".next-e2e", "static/chunks");
    const graphChunks = readdirSync(directory).filter(
      (f) => f.endsWith(".js") && readFileSync(path.join(directory, f), "utf8").includes("react-flow__attribution"),
    );
    expect(graphChunks.length).toBeGreaterThan(0);
    for (const chunk of graphChunks) await tab.route("**/" + chunk + "*", (route) => route.abort());
    await tab.goto(draftUrl);
    await tab.getByLabel("Source for account").waitFor();
    await page.getByRole("button", { name: "Remove mapping for account" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved · Revision 3" })).toBeVisible();
    await tab.getByRole("radio", { name: "Map", exact: true }).click();
    await expect(tab.getByText("The canvas couldn't load. Use the mapping list below.")).toBeVisible();
    await tab.getByLabel("Source for account").selectOption("name");
    await expect(tab.getByRole("button", { name: "Copy local JSON" })).toBeVisible();
    await expect(tab.getByText(/Combined the values/)).toBeVisible();
    const sourceCatalog = "**/mappings/sources?*";
    await tab.route(sourceCatalog, (route) =>
      route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "Catalog temporarily unavailable." } } }),
    );
    await tab.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(tab.getByText(/Couldn’t refresh the editor/)).toBeVisible();
    await expect(tab.getByRole("button", { name: "Copy local JSON" })).toBeVisible();
    await tab.unroute(sourceCatalog);
    await tab.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await tab.getByRole("button", { name: "Reload saved version", exact: true }).click();
    await tab.getByRole("dialog").getByRole("button", { name: "Reload saved version" }).click();
    await expect(tab.getByLabel("Source for account")).toHaveValue("");
    await tab.close();
    const role = (
      await f.post("/api/roles", { name: "Mapping reader " + crypto.randomUUID().slice(0, 8), permissions: ["mapping.view"] })
    ).id;
    fixtures.roles.push(role);
    const viewer = (await (await page.request.get("/api/users?q=viewer%40example.com")).json()).items[0].id;
    const member = `/api/spaces/${f.space}/members/${viewer}`;
    expect((await page.request.put(member, { headers: f.headers, data: { roles: [role] } })).ok()).toBe(true);
    const reader = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
      const r = await reader.newPage();
      await signIn(r, "viewer");
      await r.waitForURL((u) => u.pathname === "/");
      await r.goto(version);
      await expect(r.getByRole("heading", { name: "Member directory" })).toBeVisible();
      await expect(r.getByRole("button", { name: "Submit for review" })).toHaveCount(0);
      await r.goto(executionPath);
      await expect(r.getByRole("heading", { name: "Mapping execution", exact: true })).toBeVisible();
      await expect(r.getByRole("link", { name: "View call evidence" })).toHaveCount(0);
      await r.goto(version.replace(f.space, other));
      await expect(r.getByRole("heading", { name: "Page not found" })).toBeVisible();
      await r.goto(version);
      expect((await page.request.delete(member, { headers: f.headers })).ok()).toBe(true);
      await r.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      await expect(r.getByText("You no longer have access to this mapping.")).toBeVisible();
    } finally {
      await reader.close();
    }
  } finally {
    p.stop();
  }
});

test("obsolete binding operations can be disabled and repaired after publication changes", async ({ page }) => {
  const p = await provider();
  try {
    const f = await setup(page, p),
      base = `/api/spaces/${f.space}/integration-bindings`;
    const binding = await f.post(base, { connectorId: f.connector, operationKeys: ["send", "other"] });
    const before = await (await page.request.get(f.api)).json();
    await f.post(f.api + "/draft");
    const renamed = { ...before.published.spec.operations[1], key: "replacement", name: "Replacement" };
    expect(
      (
        await page.request.patch(f.api + "/draft", {
          headers: f.headers,
          data: { spec: { ...before.published.spec, operations: [before.published.spec.operations[0], renamed] } },
        })
      ).ok(),
    ).toBe(true);
    await f.publish();
    await page.goto(f.root + "/bindings");
    const edit = async () => {
      await page.getByRole("button", { name: "Actions for " + f.name }).click();
      await page.getByRole("menuitem", { name: "Edit binding" }).click();
    };
    const current = async () =>
      (await (await page.request.get(base + "/admin")).json()).items.find((r: { id: string }) => r.id === binding.id);
    await edit();
    const obsolete = page.getByRole("checkbox", { name: "other (unavailable)" });
    await expect(obsolete).toBeChecked();
    await page.getByRole("checkbox", { name: "Enable binding" }).click();
    await page.getByRole("button", { name: "Save binding" }).click();
    await expect.poll(async () => (await current()).enabled).toBe(false);
    await edit();
    await obsolete.click();
    await page.getByRole("checkbox", { name: "Replacement" }).click();
    await page.getByRole("checkbox", { name: "Enable binding" }).click();
    await page.getByRole("button", { name: "Save binding" }).click();
    await expect.poll(current).toMatchObject({ enabled: true, environments: ["dev"], operationKeys: ["send", "replacement"] });
    await edit();
    const prod = page.getByRole("checkbox", { name: "Production", exact: true });
    await prod.click();
    await page.getByRole("button", { name: "Save binding" }).click();
    await page
      .getByRole("dialog", { name: "Enable production operations?" })
      .getByRole("button", { name: "Enable production", exact: true })
      .click();
    await expect.poll(current).toMatchObject({ environments: ["dev", "prod"] });
    await edit();
    expect(
      (await page.request.patch(base + "/" + binding.id, { headers: f.headers, data: { environments: ["dev"] } })).ok(),
    ).toBe(true);
    await page.getByRole("checkbox", { name: "Replacement" }).click();
    await page.getByRole("button", { name: "Save binding" }).click();
    await expect(page.getByText(/This binding changed/)).toBeVisible();
    await expect(prod).toBeChecked();
    expect(await current()).toMatchObject({ environments: ["dev"], operationKeys: ["send", "replacement"] });
    await page.getByRole("button", { name: "Reload current binding" }).click();
    await expect(prod).not.toBeChecked();
    await expect(page.getByRole("checkbox", { name: "Replacement" })).toBeChecked();
    await prod.click();
    await page.getByRole("button", { name: "Save binding" }).click();
    await expect(page.getByRole("dialog", { name: "Enable production operations?" })).toBeVisible();
  } finally {
    p.stop();
  }
});

test("a saved numeric assignment cannot be submitted while the inspector displays an invalid replacement", async ({
  page,
  baseURL,
}) => {
  const p = await provider();
  try {
    const f = await setup(page, p),
      ids = await demoIds(baseURL);
    const binding = await f.post(`/api/spaces/${f.space}/integration-bindings`, {
      connectorId: f.connector,
      operationKeys: ["other"],
    });
    const op = binding.operations[0];
    const mapping = await f.post("/api" + f.root, {
      name: "Numeric field",
      spec: {
        schemaVersion: 1,
        source: { key: "spaces.member", version: 1 },
        operation: {
          bindingId: binding.id,
          operationKey: op.key,
          connectorVersionId: op.connectorVersionId,
          schemaHash: op.schemaHash,
        },
        fields: { other: { kind: "constant", value: 7 } },
        lookups: [],
      },
    });
    const version = `${f.root}/${mapping.id}/versions/${mapping.versions[0].id}`;
    await page.goto(version);
    const submit = page.getByRole("button", { name: "Submit for review", exact: true });
    await page.getByLabel("Sample member").selectOption(ids.superadmin);
    await expect(submit).toBeEnabled();
    await page.getByRole("button", { name: "Select other", exact: true }).click();
    await pane(page, "Settings", async () => {
      const input = page.getByLabel("Constant", { exact: true });
      await expect(input).toHaveValue("7");
      await input.fill("-");
      await expect(page.getByText("Enter a finite number.")).toBeVisible();
    });
    await expect(submit).toBeDisabled();
    await submit.evaluate((button) => (button as HTMLButtonElement).click());
    expect((await (await page.request.get("/api" + version)).json()).status).toBe("draft");
    await page.getByRole("button", { name: "Keep last valid numbers" }).click();
    await pane(page, "Settings", async () => {
      const input = page.getByLabel("Constant", { exact: true });
      await expect(input).toHaveValue("7");
      await input.fill("8");
    });
    await expect(submit).toBeEnabled();
    await submit.click();
    await expect(page.getByRole("button", { name: "Publish by override" })).toBeVisible();
    expect((await (await page.request.get("/api" + version)).json()).spec.fields.other.value).toBe(8);
  } finally {
    p.stop();
  }
});
