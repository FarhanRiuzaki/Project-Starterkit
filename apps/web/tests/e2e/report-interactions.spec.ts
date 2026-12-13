import { expect, test, type Locator, type Page } from "@playwright/test";
import { AUTH_STATE } from "./global-setup";
import { csrfOf } from "./helpers";

test.use({ storageState: AUTH_STATE, reducedMotion: "reduce", viewport: { width: 1600, height: 1100 } });

async function drop(page: Page, source: Locator, target: Locator, fraction: number) {
  await target.scrollIntoViewIfNeeded();
  const from = await source.boundingBox(), to = await target.boundingBox();
  expect(from).toBeTruthy();
  expect(to).toBeTruthy();
  await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2);
  await page.mouse.down();
  await page.mouse.move(from!.x + from!.width / 2 + 6, from!.y + from!.height / 2);
  await page.mouse.move(to!.x + to!.width * fraction, to!.y + to!.height / 2, { steps: 10 });
  await page.mouse.up();
}

test("a report field inserts on the edges, replaces in the middle, groups by drop and a keyboard lift reorders", async ({ page }) => {
  const headers = { "x-csrf-token": await csrfOf(page) };
  const { items } = await (await page.request.get("/api/spaces?q=Demo")).json();
  const space = items.find((row: { code: string }) => row.code === "demo").id;
  const root = `/spaces/${space}/reports/templates`;
  const creation = await page.request.post("/api" + root, { headers, data: {
    name: "Interactive roster " + crypto.randomUUID(), dataset: { key: "spaces.members", version: 1 },
  } });
  expect(creation.status()).toBe(201);
  const template = await creation.json();
  try {
    await page.goto(`${root}/${template.id}/versions/${template.versions[0].id}`);
    const columns = page.locator("th[data-column-id]");
    const column = (id: string) => page.locator(`th[data-column-id="${id}"]`);
    const field = (name: string) => page.getByRole("group", { name, exact: true });
    await expect(columns).toHaveCount(4);
    await drop(page, field("Username"), column("name"), 0.5);
    await expect(column("name")).toHaveAttribute("aria-label", "Username");
    await drop(page, field("Active"), column("name"), 0.08);
    await expect(columns).toHaveCount(5);
    await expect(columns.nth(0)).toHaveAttribute("aria-label", "Active");
    await drop(page, field("Role names"), column("name"), 0.92);
    await expect(columns).toHaveCount(6);
    await expect(columns.nth(2)).toHaveAttribute("aria-label", "Role names");
    await drop(page, field("Username"), page.getByLabel("Group by", { exact: true }), 0.25);
    await expect(page.getByRole("button", { name: "Stop grouping by Username" })).toBeVisible();

    const button = column("name").getByRole("button");
    await button.focus();
    await button.press("Space");
    await button.press("ArrowLeft");
    await button.press("Space");
    await expect(columns.nth(0)).toHaveAttribute("data-column-id", "name");
    await expect(button).toBeFocused();
    await button.press("Alt+ArrowRight");
    await expect(columns.nth(1)).toHaveAttribute("data-column-id", "name");
    await expect(page.getByRole("heading", { name: /^Saved · Revision / })).toBeVisible();
    await page.reload();
    await expect(columns).toHaveCount(6);
    await expect(columns.nth(1)).toHaveAttribute("data-column-id", "name");
    await expect(page.getByRole("button", { name: "Stop grouping by Username" })).toBeVisible();
  } finally {
    const archived = await page.request.patch(`/api${root}/${template.id}`, { headers, data: { archived: true } });
    expect(archived.ok()).toBe(true);
  }
});
