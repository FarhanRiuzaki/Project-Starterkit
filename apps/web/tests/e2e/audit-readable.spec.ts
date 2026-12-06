import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { AUTH_STATE } from "./global-setup";
import { csrfOf } from "./helpers";

test.use({ storageState: AUTH_STATE, reducedMotion: "reduce" });
for (const colorScheme of ["light", "dark"] as const) test(`audit comparison and coloured JSON use recorded values in ${colorScheme}`, async ({ page }) => {
  await page.emulateMedia({ colorScheme });
  await page.goto("/workflows");
  const headers = { "x-csrf-token": await csrfOf(page) };
  const level = { name: "", groups: [{ roles: [], users: [], need: { kind: "any" } }] };
  const create = await page.request.post("/api/workflows", { headers, data: { spec: { name: "", levels: [level] } } });
  expect(create.status()).toBe(201);
  const { id } = await create.json();
  try {
    expect((await page.request.patch(`/api/workflows/${id}/draft`, { headers, data: { spec: { name: "", levels: [level, { ...level, name: "Finance" }] } } })).ok()).toBe(true);
    const data = await (await page.request.get(`/api/audit/activity?targetType=workflow&targetId=${id}`)).json();
    const saved = data.items.find((item: { action: string }) => item.action === "workflow.save");
    await page.goto(`/audit/activity?targetType=workflow&targetId=${id}`);
    await expect(page.getByText(/Approval levels: 1 → 2/)).toBeVisible();
    await page.getByRole("button", { name: new RegExp(`View entry: Workflow draft saved`) }).click();
    const dialog = page.getByRole("dialog", { name: "Workflow draft saved", exact: true });
    await expect(dialog.getByRole("radio", { name: "Comparison", exact: true })).toBeChecked();
    await expect(dialog.getByText("Approval levels", { exact: true })).toBeVisible();
    await expect(dialog.getByText("Level 2 · Name", { exact: true })).toBeVisible();
    await expect(dialog.getByText("Finance", { exact: true })).toBeVisible();
    await expect(dialog.locator('[data-slot="json-view"]')).toHaveCount(0);
    expect((await new AxeBuilder({ page }).include('[role="dialog"]').analyze()).violations).toEqual([]);
    await dialog.screenshot({ path: test.info().outputPath("audit-comparison.png") });
    await dialog.getByRole("radio", { name: "JSON", exact: true }).click();
    const before = dialog.getByRole("region", { name: "Before JSON", exact: true });
    const after = dialog.getByRole("region", { name: "After JSON", exact: true });
    expect(JSON.parse(await before.innerText())).toEqual(saved.before);
    expect(JSON.parse(await after.innerText())).toEqual(saved.after);
    const colours = await after.locator('[data-token="key"], [data-token="string"], [data-token="number"]').evaluateAll(els => [...new Set(els.map(el => getComputedStyle(el).color))]);
    expect(colours.length).toBeGreaterThan(1);
    expect((await new AxeBuilder({ page }).include('[role="dialog"]').analyze()).violations).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await dialog.screenshot({ path: test.info().outputPath("audit-json.png") });
  } finally {
    await page.request.post(`/api/workflows/${id}/draft/discard`, { headers });
  }
});
