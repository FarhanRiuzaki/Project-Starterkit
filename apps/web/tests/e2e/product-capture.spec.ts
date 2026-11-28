import { writeFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { formatRelative } from "../../../../packages/ui/src/lib/format";
import { AUTH_STATE } from "./global-setup";
import { collectErrors, settleAnimations } from "./helpers";
import reference from "./capture/reference.json" with { type: "json" };

test.setTimeout(90_000);
test.use({ storageState: AUTH_STATE, reducedMotion: "reduce" });
const NOW = Date.parse(reference.now);

function fixtureTime(at: string) {
  expect(Date.parse(at), `Unpinned timestamp: ${at}`).toBeGreaterThanOrEqual(Date.parse(reference.earliest));
  expect(Date.parse(at), `Future timestamp: ${at}`).toBeLessThanOrEqual(NOW);
}

/** Add a screen only after its seed pins every displayed timestamp; see capture/README.md. */
const SCREENS = [
  { id: "users", path: "/users", title: "Users" },
  { id: "user-detail", path: `/users/${reference.adminId}`, title: "Admin User" },
  { id: "dashboard", path: "/", title: "Dashboard" },
  { id: "approval-decision", path: "/approvals", title: "Borobudur" },
] as const;

async function settled(page: Page, title: string) {
  await expect(page.getByRole("heading", { level: 1, name: title, exact: true })).toBeVisible();
  await expect(page.locator('[data-slot="body-loading"], [data-slot="skeleton"]:visible, [aria-busy="true"]:visible')).toHaveCount(0);
  if (title === "Dashboard") await expect(page.locator("svg.recharts-surface").first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForLoadState("networkidle");
  await settleAnimations(page);
  await expect.poll(() => page.evaluate(() => document.getAnimations().filter((a) =>
    a.playState !== "finished" && a.effect?.getTiming().iterations !== Infinity).length)).toBe(0);
  if (!test.info().project.use.isMobile) {
    await expect(page.getByRole("complementary", { name: "Main navigation" })).toHaveCSS("opacity", "1");
    await expect(page.locator('[data-slot="sidebar-nav"] a span.animate-reveal-in').first()).toHaveCSS("opacity", "1");
  }
  await page.mouse.move(1, 1);
}

async function browserTimes(page: Page) {
  const times = await page.locator("#content time[datetime]").evaluateAll((nodes) => nodes.map((n) => ({ at: n.getAttribute("datetime")!, text: n.textContent })));
  expect(times.length).toBeGreaterThan(0);
  for (const t of times) { fixtureTime(t.at); expect(t.text, t.at).toBe(formatRelative(Date.parse(t.at), NOW)); }
  expect(await page.evaluate(() => Date.now())).toBe(NOW);
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date(reference.now));
});

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme });
    for (const screen of SCREENS) {
      test(`${screen.id}: server and browser times agree; ${colorScheme} capture`, async ({ page }, testInfo) => {
        const errors = collectErrors(page);
        let path: string = screen.path;
        if (screen.id === "approval-decision") {
          const list = await (await page.request.get("/api/approvals?q=Borobudur&status=pending")).json();
          expect(list.items).toHaveLength(1);
          path += `/${list.items[0].id}`;
        }
        const response = await page.goto(path);
        const html = await response!.text();
        const serverTimes = [...html.matchAll(/<time\b[^>]*dateTime="([^"]+)"[^>]*>([^<]*)<\/time>/gi)];
        expect(serverTimes.length, "relative times are in the server HTML").toBeGreaterThan(0);
        for (const [, at, label] of serverTimes) { fixtureTime(at!); expect(label, at).toBe(formatRelative(Date.parse(at!), NOW)); }
        await settled(page, screen.title);
        await browserTimes(page);
        await expect(page.locator("html")).toHaveClass(colorScheme === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b)/);
        expect(errors).toEqual([]);
        writeFileSync(testInfo.outputPath("time-reference.json"), JSON.stringify({ reference: reference.now, serverTimes: serverTimes.length }));
        const name = `product-${screen.id}-${colorScheme}.png`;
        // Ignore only small raster noise; reject visible tint changes and allow no differing pixels.
        const screenshot = { fullPage: true, animations: "disabled" as const, scale: "css" as const };
        await expect(page).toHaveScreenshot(name, { ...screenshot, threshold: 0.02, maxDiffPixels: 0 });
        await page.screenshot({ ...screenshot, path: testInfo.outputPath(name) });
      });
    }
  });
}

test("client navigation renders the same eight-day sign-in as the server", async ({ page }) => {
  await page.goto("/users");
  await settled(page, "Users");
  await page.getByRole("link", { name: "Admin User", exact: true }).click();
  await settled(page, "Admin User");
  await browserTimes(page);
  await expect(page.locator(`dd time[datetime="2030-01-12T05:00:00.000Z"]`)).toHaveText("8 days ago");
});

test("the timestamp guard rejects a leaked ambient date", () => {
  expect(() => fixtureTime("2026-11-28T05:00:00.000Z")).toThrow("Unpinned timestamp");
  expect(() => fixtureTime("2031-01-20T05:00:00.000Z")).toThrow("Future timestamp");
  fixtureTime("2030-01-12T05:00:00.000Z");
});

// Review evidence at the stacking boundary, in addition to the desktop/phone baselines.
for (const colorScheme of ["light", "dark"] as const) test(`approval at 1024 and 1280 px: ${colorScheme}`, async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "The phone already has its own capture.");
  await page.emulateMedia({ colorScheme });
  const list = await (await page.request.get("/api/approvals?q=Borobudur&status=pending")).json();
  expect(list.items).toHaveLength(1);
  await page.goto(`/approvals/${list.items[0].id}`);
  for (const width of [1024, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await settled(page, "Borobudur");
    await page.screenshot({ path: testInfo.outputPath(`approval-${width}-${colorScheme}.png`), fullPage: true, animations: "disabled", scale: "css" });
  }
});
