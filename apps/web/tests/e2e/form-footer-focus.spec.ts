import { expect, test } from "@playwright/test";
import { AUTH_STATE } from "./global-setup";
import { demoIds, expectNoHorizontalScroll } from "./helpers";

/**
 * WCAG 2.4.11 Focus Not Obscured (AA) on the form pages that mount the sticky FormFooter (packages/ui/src/ds/form-layout.tsx):
 * Tab from the page heading through every control; once the scroll has settled, the focused control (a native radio or
 * checkbox through its label) shows at least one of nine sample points, i.e. it is never entirely under the footer or
 * another fixed layer. Before base.css gave the controls beside the footer a scroll margin, New user hid its sign-in
 * method radios (390, 1024, 1280 px), its password field (390) and Generate / Copy password (834 × 1112) under the footer.
 * Runs in the desktop project; each viewport is its own context (390 px with touch, like the mobile project).
 */
test.use({ storageState: AUTH_STATE, reducedMotion: "reduce" });

const SIZES = [[390, 844, true], [834, 1112, false], [1024, 768, false], [1280, 800, false], [1440, 900, false]] as const;

for (const [width, height, touch] of SIZES) test(`a focused control is never entirely under the sticky form footer at ${width} × ${height}`, async ({ browser, baseURL }) => {
  const ids = await demoIds(baseURL);
  const pages = ["/users/new", `/users/${ids.admin}/edit`, "/projects/new", `/projects/${ids.project}/edit`, "/me", "/workflows/rules?change=projects.archive"];
  const context = await browser.newContext({ baseURL, storageState: AUTH_STATE, reducedMotion: "reduce", viewport: { width, height }, hasTouch: touch, isMobile: touch });
  const page = await context.newPage();
  const hidden: string[] = [];
  try {
    for (const path of pages) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      // the page mounts one sticky footer (FormActions): read from its style, not its markup
      expect(await page.locator("#content").evaluate((c) => [...c.querySelectorAll("div")].filter((d) => { const s = getComputedStyle(d); return s.position === "sticky" && s.bottom === "0px" && !!d.querySelector("button"); }).length), `${path}: sticky footer`).toBe(1);
      await expectNoHorizontalScroll(page);
      await page.locator("#content h1").first().evaluate((h: HTMLElement) => { window.scrollTo(0, 0); h.tabIndex = -1; h.focus(); });
      let stops = 0;
      for (let i = 0; i < 80; i++) {
        await page.keyboard.press("Tab");
        const s = await page.evaluate(async () => {
          const w = window as unknown as { sweepSeen?: Set<Element> };
          const e = document.activeElement as HTMLElement | null;
          if (!e || e === document.body) return null;
          if (w.sweepSeen?.has(e)) return "again" as const;
          (w.sweepSeen ??= new Set()).add(e);
          const t = (e instanceof HTMLInputElement && ["checkbox", "radio"].includes(e.type) && e.closest("label")) || e;
          // settled: the window's scroll and the control's position held for one frame
          const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
          let last = "";
          for (let n = 0; n < 60; n++) { await frame(); const now = `${scrollY} ${t.getBoundingClientRect().top}`; if (now === last) break; last = now; }
          const r = t.getBoundingClientRect();
          const points = [0.15, 0.5, 0.85].flatMap((x) => [0.15, 0.5, 0.85].map((y) => [r.left + r.width * x, r.top + r.height * y] as const));
          const shown = points.filter(([x, y]) => t.contains(document.elementFromPoint(x, y))).length;
          return { shown, name: e.id || e.getAttribute("aria-label") || e.textContent?.trim().slice(0, 30) || e.tagName, top: Math.round(r.top) };
        });
        if (s === "again") break;
        if (!s) continue;
        stops++;
        if (s.shown === 0) hidden.push(`${path}: ${s.name} (top ${s.top} of ${height})`);
      }
      expect(stops, `${path}: the Tab sweep reached its controls`).toBeGreaterThan(4);
    }
  } finally { await context.close(); }
  expect(hidden, "controls entirely hidden when focused").toEqual([]);
});
