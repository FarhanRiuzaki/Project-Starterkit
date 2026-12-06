import { expect, test } from "@playwright/test";
import type { ActivityDto } from "@starterkit/shared/contracts/audit";
import { AUTH_STATE } from "./global-setup";
import { csrfOf } from "./helpers";

test.use({ storageState: AUTH_STATE, reducedMotion: "reduce" });

for (const fails of [false, true]) test(fails ? "a failed autosave prevents discard and keeps the draft available" : "discard waits for autosave and keeps the named workflow definition in the audit after deletion", async ({ page }) => {
  await page.goto("/workflows");
  const headers = { "x-csrf-token": await csrfOf(page) };
  const levels = [{ name: "Finance review", groups: [{ roles: ["Admin"], users: [], need: { kind: "any" } }] }];
  const created = await page.request.post("/api/workflows", { headers, data: { spec: { name: "", levels } } });
  expect(created.status()).toBe(201);
  const { id } = await created.json() as { id: string };
  const name = `Retained workflow ${Date.now()}`;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  let discards = 0;
  await page.route(`**/api/workflows/${id}/draft`, async route => {
    if (route.request().method() !== "PATCH") return route.continue();
    entered(); await held;
    if (fails) await route.fulfill({ status: 500, json: { error: { code: "internal", message: "The draft could not be saved." } } });
    else await route.continue();
  });
  page.on("request", request => { if (request.url().endsWith(`/workflows/${id}/draft/discard`)) discards++; });
  try {
    await page.goto(`/workflows/${id}`);
    await page.getByRole("textbox", { name: "Name", exact: true }).fill(name);
    await started;
    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Discard draft", exact: true }).click();
    const confirm = page.getByRole("dialog", { name: "Discard draft 1", exact: true });
    await confirm.getByRole("button", { name: "Discard draft", exact: true }).click();
    await page.waitForTimeout(200); // The PATCH is deliberately held: no discard may overtake it.
    expect(discards).toBe(0);
    release();
    if (fails) {
      await expect(confirm).toContainText("The draft could not be saved or discarded.");
      expect(discards).toBe(0);
      expect((await page.request.get(`/api/workflows/${id}`)).status()).toBe(200);
      return;
    }
    await expect(page).toHaveURL(/\/workflows$/);
    expect((await page.request.get(`/api/workflows/${id}`)).status()).toBe(404);
    const history = await (await page.request.get(`/api/audit/activity?targetType=workflow&targetId=${id}`)).json() as { items: ActivityDto[] };
    const entry = history.items.find(e => e.action === "workflow.discard")!;
    expect(entry.target.label).toBe(name);
    expect(entry.before).toMatchObject({ name, spec: { name, levels } });
    await page.goto(`/audit/activity?entry=${entry.id}`);
    const detail = page.getByRole("dialog", { name: "Workflow draft discarded", exact: true });
    await expect(detail).toContainText(name);
    await expect(detail).toContainText("Finance review");
    await expect(detail.getByRole("heading", { name: "Values before discard", exact: true })).toBeVisible();
  } finally {
    release();
    await page.unrouteAll({ behavior: "wait" });
    await page.request.post(`/api/workflows/${id}/draft/discard`, { headers });
  }
});
