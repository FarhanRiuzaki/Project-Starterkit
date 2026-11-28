import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { settleAnimations } from "./helpers";

/** macOS WebKit follows the OS keyboard preference: Option+Tab includes links/buttons without changing it. */
export async function tab(page: Page, reverse = false) {
  const option = process.platform === "darwin" && page.context().browser()?.browserType().name() === "webkit" ? "Alt+" : "";
  await page.keyboard.press(`${option}${reverse ? "Shift+" : ""}Tab`);
}

/** All impacts, no excluded nodes or disabled rules. Results remain attached even when a later assertion fails. */
export async function audit(page: Page, state: string) {
  await settleAnimations(page);
  const arrival = await page.evaluate(() => {
    const el = document.activeElement;
    if (el?.tagName !== "H1") return [];
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x + Math.min(40, r.width / 2), r.y + r.height / 2)) ? [] : [`Heading ${el.textContent} is obscured`];
  });
  await evidence(page, state, "arrival-2.4.11", arrival);
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  const violations = axe.violations.map(v => ({ rule: v.id, impact: v.impact, nodes: v.nodes.map(n => ({ target: n.target, summary: n.failureSummary })) }));
  await test.info().attach(`${state}-axe`, { body: JSON.stringify(violations, null, 2), contentType: "application/json" });
  await evidence(page, state, "axe", violations);
  await keyboardSweep(page, state);
}

export async function evidence(page: Page, state: string, criterion: string, failures: unknown[]) {
  if (failures.length) {
    const path = test.info().outputPath(`${state}-${criterion}-${test.info().attachments.length}.png`);
    // Chromium's full-page capture can reset coarse-pointer emulation; a viewport capture preserves the project.
    await page.screenshot({ path, scale: "css" });
    await test.info().attach(`${state}-${criterion}`, { path, contentType: "image/png" });
  }
  expect.soft(failures, `${state}: ${criterion}`).toEqual([]);
}

/** Tab, not element.focus(): exercise browser scrolling under fixed/sticky layers. Check nine points on every stop.
 * A complete cycle must visit every visible native tab stop (radio groups use their checked member).
 * aria-activedescendant options are exercised separately by the palette test. */
export async function keyboardSweep(page: Page, state: string) {
  const selector = 'a[href],button,input,select,textarea,summary,[tabindex="0"]';
  const menu = page.getByRole("menu").filter({ visible: true });
  if (await menu.count()) {
    const items = menu.getByRole("menuitem"), count = await items.count(), failures: string[] = [];
    const visited: string[] = [];
    await page.keyboard.press("Home");
    for (let i = 0; i < count; i++) {
      const item = items.nth(i);
      await expect(item).toBeFocused();
      const visible = await item.evaluate(el => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); });
      visited.push(await item.innerText());
      if (!visible) failures.push(visited[i]!);
      if (i + 1 < count) await page.keyboard.press("ArrowDown");
    }
    await test.info().attach(`${state}-keyboard`, { body: JSON.stringify({ expected: count, visited, failures }), contentType: "application/json" });
    await evidence(page, state, "2.4.11", failures);
    return;
  }
  const dialog = page.getByRole("dialog").filter({ visible: true });
  const root = await dialog.count() ? dialog.last() : page.locator("body");
  const expected = await root.locator(selector).evaluateAll(nodes => nodes.filter(e => {
    const el = e as HTMLElement;
    return el.tabIndex >= 0 && !el.matches(':disabled,input[type="hidden"],[data-radix-focus-guard]') && !el.closest('[inert],[aria-hidden="true"]') && el.checkVisibility({ visibilityProperty: true }) &&
      !(el instanceof HTMLInputElement && el.type === "radio" && !el.checked && document.querySelector(`input[type="radio"][name="${el.name}"]:checked`));
  }).map((el, i) => { el.setAttribute("data-w27-tab", String(i)); return String(i); }));
  const seen = new Set<string>(), failures: string[] = [], order: string[] = [];
  // Reset the sequential-navigation starting point only; every control below is reached with a real Tab.
  await root.evaluate(el => { const old = el.getAttribute("tabindex"); (el as HTMLElement).tabIndex = -1; (el as HTMLElement).focus(); if (old === null) el.removeAttribute("tabindex"); else el.setAttribute("tabindex", old); });
  for (let i = 0; i < expected.length + 5; i++) {
    await tab(page);
    // Let the preceding rail tooltip exit. Otherwise a machine-speed Tab loop samples overlapping exit frames,
    // not the settled focused control, and the offending row varies with CPU load.
    await page.evaluate(async () => {
      await Promise.all(document.getAnimations().filter(a => a.playState === "running" && a.effect instanceof KeyframeEffect &&
        a.effect.getTiming().iterations !== Infinity && a.effect.target?.closest('[data-radix-popper-content-wrapper]')).map(a => a.finished.catch(() => {})));
    });
    const stop = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const id = el?.getAttribute("data-w27-tab");
      const label = el?.getAttribute("aria-label") || el?.textContent?.trim().slice(0, 70) || el?.id || el?.tagName;
      const target = el instanceof HTMLInputElement && ["checkbox", "radio"].includes(el.type) ? el.closest("label") || el : el;
      const r = target.getBoundingClientRect();
      const points = [0.15, 0.5, 0.85].flatMap(x => [0.15, 0.5, 0.85].map(y => [r.x + r.width * x, r.y + r.height * y]));
      const visible = points.filter(([x, y]) => x! >= 0 && x! < innerWidth && y! >= 0 && y! < innerHeight && target.contains(document.elementFromPoint(x!, y!))).length;
      const covers = points.flatMap(([x, y]) => {
        let hit = document.elementFromPoint(x!, y!);
        if (!hit || target.contains(hit)) return [];
        while (hit && hit !== document.body) {
          if (["fixed", "sticky"].includes(getComputedStyle(hit).position) && !hit.contains(target)) return [`${hit.getAttribute("data-slot") || hit.getAttribute("role") || hit.tagName}: ${hit.textContent?.trim().slice(0, 80)}`];
          hit = hit.parentElement;
        }
        return [];
      });
      return { id, label, visible, covers, body: el === document.body || el.hasAttribute("data-radix-focus-guard"), rect: { x: r.x, y: r.y, width: r.width, height: r.height } };
    });
    if (stop.body) continue; // browser chrome between the last and first stop; never allowed after a flow action
    if (stop.id && seen.has(stop.id)) break;
    if (stop.id) seen.add(stop.id);
    order.push(stop.label ?? "unnamed");
    if (!stop.visible || stop.covers.length) {
      failures.push(`${stop.label}: ${stop.visible ? `covered by ${[...new Set(stop.covers)].join(", ")}` : "entirely obscured/offscreen"} ${JSON.stringify(stop.rect)}`);
      await test.info().attach(`${state}-obscured-${i}`, { body: await page.screenshot({ scale: "css" }), contentType: "image/png" });
    }
    if (seen.size === expected.length) break;
  }
  const missing = expected.filter(id => !seen.has(id));
  await test.info().attach(`${state}-keyboard`, { body: JSON.stringify({ expected: expected.length, visited: seen.size, order, missing, failures }, null, 2), contentType: "application/json" });
  await evidence(page, state, "2.4.11", failures);
  expect.soft(missing, `${state}: every tab stop visited`).toEqual([]);
  // WebKit can retain the sequential starting point when a dialog root is focused. The cycle must still have
  // reading order; the request test separately pins the concrete Note -> Approve -> Reject entry sequence.
  const first = expected.indexOf([...seen][0] ?? "");
  const cycle = [...expected.slice(first), ...expected.slice(0, first)];
  await evidence(page, state, "2.4.3", JSON.stringify([...seen]) === JSON.stringify(cycle) ? [] : [{ expected, actual: [...seen] }]);
}

/** WCAG 24px or non-intersecting 24px centre circles; touch must reach 44px without the spacing exception.
 * Include CSS pseudo hit areas, and verify their centre/edge hit tests, rather than treating CSS size as proof. */
export async function targets(page: Page, controls: Locator, state: string, touch: boolean) {
  expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches), `${state}: pointer emulation preserved`).toBe(touch);
  const measurements = await controls.evaluateAll((nodes, touch) => {
    const visible = (e: Element) => e.checkVisibility({ visibilityProperty: true }) && !e.closest('[inert],[aria-hidden="true"]');
    const box = (e: Element) => {
      const r = e.getBoundingClientRect(), p = getComputedStyle(e, "::before");
      const expanded = p.content !== "none" && p.position === "absolute";
      const w = Math.max(r.width, expanded ? parseFloat(p.width) || 0 : 0), h = Math.max(r.height, expanded ? parseFloat(p.height) || 0 : 0);
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, w, h };
    };
    const others = [...document.querySelectorAll('a[href],button,input,select,textarea,[role="option"]')].filter(visible);
    return nodes.filter(visible).map(el => {
      const b = box(el), min = touch ? 44 : 24;
      const spacing = !touch && others.every(other => {
        if (other === el || other.contains(el) || el.contains(other)) return true;
        const o = box(other);
        if (o.w < 24 || o.h < 24) return Math.hypot(b.x - o.x, b.y - o.y) >= 24;
        return Math.hypot(Math.max(Math.abs(b.x - o.x) - o.w / 2, 0), Math.max(Math.abs(b.y - o.y) - o.h / 2, 0)) >= 12;
      });
      return { label: el.getAttribute("aria-label") || el.textContent?.trim(), ...b, pass: (b.w >= min - 0.5 && b.h >= min - 0.5) || spacing };
    });
  }, touch);
  expect(measurements.length, `${state}: measured controls`).toBeGreaterThan(0);
  await test.info().attach(`${state}-targets`, { body: JSON.stringify(measurements, null, 2), contentType: "application/json" });
  await evidence(page, state, touch ? "44px-touch" : "2.5.8", measurements.filter(m => !m.pass));
  const labels: string[] = [], hits: string[] = [], virtualFocus: string[] = [];
  if (await controls.first().getAttribute("role") === "option") {
    await page.getByRole("combobox").press("Home");
    await expect(controls.first()).toHaveAttribute("aria-selected", "true");
  }
  for (const control of await controls.all()) {
    if (!await control.isVisible()) continue;
    if (await control.getAttribute("role") === "option") {
      // cmdk keeps DOM focus on its input: drive every result by arrows, not programmatic scrolling/focus.
      const input = page.getByRole("combobox"), id = await control.getAttribute("id");
      if (await control.getAttribute("aria-selected") !== "true") await input.press("ArrowDown");
      await expect(control).toHaveAttribute("aria-selected", "true");
      if (await input.getAttribute("aria-activedescendant") !== id) virtualFocus.push(`${await control.innerText()}: selected option is not exposed by aria-activedescendant`);
      const visible = await control.evaluate(el => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); });
      if (!visible) virtualFocus.push(await control.innerText());
    } else await control.scrollIntoViewIfNeeded();
    const hit = await control.evaluate((el, min) => {
      if (el.matches(":disabled,[aria-disabled=true]")) return true;
      const r = el.getBoundingClientRect(), p = getComputedStyle(el, "::before");
      const w = Math.max(r.width, p.content !== "none" ? parseFloat(p.width) || 0 : 0);
      const h = Math.max(r.height, p.content !== "none" ? parseFloat(p.height) || 0 : 0);
      if (w < min || h < min) return true; // size/spacing failure already reported above
      return [-1, 0, 1].every(x => [-1, 0, 1].every(y => el.contains(document.elementFromPoint(r.x + r.width / 2 + x * (min / 2 - 1), r.y + r.height / 2 + y * (min / 2 - 1)))));
    }, touch ? 44 : 24);
    if (!hit) hits.push(await control.getAttribute("aria-label") || await control.innerText());
    const label = await control.evaluate(el => {
      if (el instanceof HTMLInputElement) return [...(el.labels ?? [])].map(l => l.textContent).join(" ").trim();
      const copy = el.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('[aria-hidden="true"],[data-slot="count-badge"],kbd,svg').forEach(n => n.remove());
      return copy.textContent?.replace(/\s+/g, " ").trim() ?? "";
    });
    if (label) try {
      await expect(control).toHaveAccessibleName(new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), { timeout: 1 });
    } catch { labels.push(`${label}: ${await control.ariaSnapshot()}`); }
  }
  await evidence(page, state, "target-hit-area", hits);
  await evidence(page, state, "2.5.3", labels);
  await evidence(page, state, "virtual-focus-2.4.11", virtualFocus);
}

export async function reflow(page: Page, state: string) {
  const old = page.viewportSize()!;
  await page.setViewportSize({ width: 320, height: 844 });
  await settleAnimations(page);
  const size = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: innerWidth }));
  await test.info().attach(`${state}-reflow`, { body: JSON.stringify(size), contentType: "application/json" });
  await evidence(page, state, "1.4.10-320px", size.scroll > 320 || size.inner > 320 ? [size] : []);
  await page.setViewportSize(old);
}

export async function notBody(page: Page, state = "after-action") {
  try { await expect.poll(() => page.evaluate(() => document.activeElement?.tagName), { timeout: 1000 }).not.toBe("BODY"); }
  catch { await evidence(page, state, "focus-not-body", ["Focus fell to body"]); }
}
