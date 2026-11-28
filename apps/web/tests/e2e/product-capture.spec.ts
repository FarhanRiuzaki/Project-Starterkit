import { writeFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { formatRelative } from "../../../../packages/ui/src/lib/format";
import { AUTH_STATE } from "./global-setup";
import { collectErrors, settleAnimations } from "./helpers";
import reference from "./capture/reference.json" with { type: "json" };

test.setTimeout(90_000);
test.use({ storageState: AUTH_STATE, reducedMotion: "reduce" });
const NOW = Date.parse(reference.now);

/** Add one row to capture another populated screen in both themes and both projects. */
const SCREENS = [
  { id: "users", path: "/users", title: "Users" },
  { id: "user-detail", path: `/users/${reference.adminId}`, title: "Admin User" },
  { id: "dashboard", path: "/", title: "Dashboard" },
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
  for (const t of times) expect(t.text, t.at).toBe(formatRelative(Date.parse(t.at), NOW));
  expect(await page.evaluate(() => Date.now())).toBe(NOW);
}

test.beforeEach(async ({ page }) => {
  if (process.env.E2E_CAPTURE_HOST_TIME) await page.clock.setFixedTime(new Date(process.env.E2E_CAPTURE_HOST_TIME));
  await page.clock.setFixedTime(new Date(reference.now));
});

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme });
    for (const screen of SCREENS) {
      test(`${screen.id}: server and browser times agree; ${colorScheme} capture`, async ({ page }, testInfo) => {
        const errors = collectErrors(page);
        const response = await page.goto(screen.path);
        const html = await response!.text();
        const serverTimes = [...html.matchAll(/<time\b[^>]*dateTime="([^"]+)"[^>]*>([^<]*)<\/time>/gi)];
        expect(serverTimes.length, "relative times are in the server HTML").toBeGreaterThan(0);
        for (const [, at, label] of serverTimes) expect(label, at).toBe(formatRelative(Date.parse(at!), NOW));
        await settled(page, screen.title);
        await browserTimes(page);
        await expect(page.locator("html")).toHaveClass(colorScheme === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b)/);
        expect(errors).toEqual([]);
        writeFileSync(testInfo.outputPath("time-reference.json"), JSON.stringify({ ambient: process.env.E2E_CAPTURE_HOST_TIME ?? "real host", reference: reference.now, serverTimes: serverTimes.length }));
        const name = `product-${screen.id}-${colorScheme}.png`;
        // Same color/antialias comparator as ds.spec; unlike its 0.002 ratio, allow no differing pixels.
        const screenshot = { fullPage: true, animations: "disabled" as const, scale: "css" as const };
        await expect(page).toHaveScreenshot(name, { ...screenshot, maxDiffPixels: 0 });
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

test("sidebar fade is transient and the settled labels remain opaque", async ({ page, isMobile }, testInfo) => {
  test.skip(isMobile, "The expanded sidebar is a desktop surface.");
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
  await page.addInitScript(() => {
    const samples: { ms: number; shell: string; label: string }[] = [];
    Object.assign(window, { captureSidebarSamples: samples });
    const sample = () => {
      const shell = document.querySelector("aside");
      const label = document.querySelector('[data-slot="sidebar-nav"] a span.animate-reveal-in');
      if (shell && label) samples.push({ ms: performance.now(), shell: getComputedStyle(shell).opacity, label: getComputedStyle(label).opacity });
      if (performance.now() < 3000) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await page.goto("/users");
  await settled(page, "Users");
  await page.waitForFunction(() => performance.now() >= 3000);
  const samples = await page.evaluate(() => (window as unknown as { captureSidebarSamples: { ms: number; shell: string; label: string }[] }).captureSidebarSamples);
  expect(samples.length).toBeGreaterThan(0);
  expect(samples.filter((s) => s.ms > 2000).every((s) => s.shell === "1" && s.label === "1")).toBe(true);
  writeFileSync(testInfo.outputPath("sidebar-natural-timeline.json"), JSON.stringify(samples, null, 2));
  await page.screenshot({ path: testInfo.outputPath("sidebar-settled.png"), scale: "css" });
  // Reconstruct a named early animation frame for the reviewer; do not pass it off as an unmodified capture.
  const animations = await page.locator("aside").evaluate((aside) => {
    return aside.getAnimations({ subtree: true }).filter((a) => a instanceof CSSAnimation && a.animationName === "fade-in").map((a) => {
      a.pause(); a.currentTime = 10;
      return { duration: a.effect!.getTiming().duration, frame: 10 };
    });
  });
  expect(animations.length).toBeGreaterThan(0);
  writeFileSync(testInfo.outputPath("sidebar-reconstructed-frame.json"), JSON.stringify(animations));
  await page.screenshot({ path: testInfo.outputPath("sidebar-fade-paused-at-10ms.png"), scale: "css", animations: "allow" });
});
