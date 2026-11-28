import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { AUTH_STATE } from "./global-setup";

/**
 * WCAG 1.4.3 while a list is pending (packages/ui/src/ds/data-table.tsx): the kept rows stay at full contrast and the
 * busy state shows as a progress line over the table, with aria-busy. Before, the whole body was dimmed to 0.6: the
 * email caption fell from 5.35:1 to 2.44:1 and "Active" from 5.39:1 to 2.55:1 (light). Light and dark, every palette;
 * W1-1's freeze (checkboxes and row actions disabled) is checked by users-selection.spec.ts and asserted here too.
 */
test.use({ storageState: AUTH_STATE, reducedMotion: "reduce" });

const PALETTES = ["current", "burgundy", "espresso", "mocha", "onyx"];

/** Contrast of the first row's email, status label and status mark against the opaque background behind each, after every ancestor's opacity. */
function ratios(page: Page) {
  return page.evaluate(() => {
    const parse = (s: string) => { const v = s.match(/[\d.]+/g)!.map(Number); return { r: v[0]!, g: v[1]!, b: v[2]!, a: v[3] ?? 1 }; };
    const lum = (c: { r: number; g: number; b: number }) => { const f = (x: number) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
    const ratio = (a: { r: number; g: number; b: number }, b: { r: number; g: number; b: number }) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m) as [number, number]; return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100; };
    const row = document.querySelector('table[aria-label="Users"] tbody tr')!;
    const of = (el: Element) => {
      let opacity = 1; for (let e: Element | null = el; e; e = e.parentElement) opacity *= parseFloat(getComputedStyle(e).opacity);
      let bg = { r: 255, g: 255, b: 255, a: 1 }; for (let e: Element | null = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c.a >= 1) { bg = c; break; } }
      const fg = parse(getComputedStyle(el).color); // the status mark is drawn in currentColor
      const a = fg.a * opacity, mix = (k: "r" | "g" | "b") => fg[k] * a + bg[k] * (1 - a);
      return ratio({ r: mix("r"), g: mix("g"), b: mix("b") }, bg);
    };
    const chip = row.querySelector('[data-slot="status-chip"]')!;
    return { email: of(row.querySelector(".text-caption")!), status: of(chip.querySelector(":scope > span:not([aria-hidden])")!), mark: of(chip.querySelector("svg")!) };
  });
}

for (const scheme of ["light", "dark"] as const) test(`a pending list keeps its rows at full contrast and shows it is busy (${scheme})`, async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: AUTH_STATE, reducedMotion: "reduce", colorScheme: scheme, viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const table = page.getByRole("table", { name: "Users", exact: true });
  await page.goto("/users");
  await expect(table.getByRole("link", { name: "Admin User", exact: true })).toBeVisible();
  const rest = await ratios(page);
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  await page.route("**/api/users?**", async (route) => { await held; await route.continue(); });
  try {
    await table.getByRole("button", { name: /^Created/ }).click();
    await expect(table).toHaveAttribute("aria-busy", "true");
    await page.waitForTimeout(400); // past any fade
    const pending = await ratios(page);
    test.info().annotations.push({ type: "ratios", description: JSON.stringify({ scheme, rest, pending }) });
    expect(pending, "no dim: the pending rows read as they do at rest").toEqual(rest);
    expect(pending.email).toBeGreaterThanOrEqual(4.5);
    expect(pending.status).toBeGreaterThanOrEqual(4.5);
    expect(pending.mark).toBeGreaterThanOrEqual(3);
    // still plainly busy: the progress line over the table, and W1-1's freeze
    await expect(page.getByRole("progressbar", { name: "Loading Users", exact: true })).toBeVisible();
    for (const checkbox of await table.getByRole("checkbox").all()) await expect(checkbox).toBeDisabled();
    await expect(table.getByRole("button", { name: "Actions for Admin User", exact: true })).toBeDisabled();
    for (const palette of PALETTES) {
      await page.locator("html").evaluate((e, p) => { e.dataset.palette = p; }, palette);
      const axe = await new AxeBuilder({ page }).include('table[aria-label="Users"] tbody').withRules(["color-contrast"]).analyze();
      expect(axe.violations.flatMap((v) => v.nodes.map((n) => `${palette}: ${n.target.join(" ")} ${n.any[0]?.message ?? ""}`)), `${scheme} ${palette}`).toEqual([]);
    }
  } finally { release(); await context.close(); }
});
