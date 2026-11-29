import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { settleAnimations } from "./helpers";
import { defects, expectedDefect, reconcile, type DefectId } from "./wave1-a11y-ledger";

export async function tab(page: Page, reverse = false) {
  const option = process.platform === "darwin" && page.context().browser()?.browserType().name() === "webkit" ? "Alt+" : "";
  await page.keyboard.press(`${option}${reverse ? "Shift+" : ""}Tab`);
}

/** P7: wait for scrolling to settle, not just for the key event to finish. WebKit can defer its first scroll. */
export async function settleFocus(page: Page) {
  const webkit = page.context().browser()?.browserType().name() === "webkit";
  await page.evaluate(async webkit => {
    if (webkit) await new Promise(resolve => setTimeout(resolve, 650));
    let previous = "", stable = 0;
    for (let i = 0; i < 60 && stable < 3; i++) {
      await new Promise(requestAnimationFrame);
      const r = document.activeElement?.getBoundingClientRect();
      const key = JSON.stringify([scrollX, scrollY, r?.x, r?.y, r?.width, r?.height]);
      stable = key === previous ? stable + 1 : 0; previous = key;
    }
  }, webkit);
}

export async function evidence(page: Page, state: string, criterion: string, failures: string[], known?: DefectId) {
  const expected = known ? expectedDefect(known, state, test.info().project.name, test.info().project.use.colorScheme ?? await page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) : [];
  const result = reconcile(failures, expected);
  await test.info().attach(`${state}-${criterion}`, { body: JSON.stringify({ known: known ? defects[known] ?? null : null, failures, expected, ...result }), contentType: "application/json" });
  if (result.unexpected.length || result.stale.length) {
    // S1: fullPage screenshots can reset Chromium's pointer emulation; viewport captures only.
    await test.info().attach(`${state}-failure`, { body: await page.screenshot({ scale: "css" }), contentType: "image/png" });
  }
  expect.soft(result, `${state}: ${known ?? criterion} (new and stale findings both fail)`).toEqual({ unexpected: [], stale: [] });
}

/** All A/AA impacts, no exclusion. P2 is recorded separately only inside a modal Radix menu. */
export async function audit(page: Page, state: string, sweep = false) {
  // Home's segmented control animates after hydration; wait through its late indicator before contrast sampling.
  if (state.startsWith("home-") || state.startsWith("queue-")) await settleAnimations(page);
  // Callers await the actual state; reduced-motion contexts only need current finite animations to finish.
  await page.evaluate(async () => {
    await Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})));
    await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame);
  });
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  const menuOpen = await page.getByRole("menu").isVisible();
  const findings: string[] = [];
  for (const violation of axe.violations) {
    // Gate 6 P2: Radix hides modal-menu siblings; axe's aria-hidden-focus is not a keyboard leak.
    if (menuOpen && violation.id === "aria-hidden-focus") {
      await test.info().attach("P2-Radix-rule-result", { body: JSON.stringify(violation), contentType: "application/json" });
    }
    for (const node of violation.nodes) {
      const selector = node.target.join(" ");
      if (menuOpen && violation.id === "aria-hidden-focus" && await page.locator(selector).evaluate(el =>
        el.getAttribute("data-aria-hidden") === "true" && !el.closest('[role="menu"]') && !el.querySelector('[role="menu"]'))) continue;
      const element = state === "users-pending" && violation.id === "color-contrast"
        ? await page.locator(selector).evaluate(el => {
          if (!el.closest("tbody")) return el.outerHTML;
          const parts: string[] = [];
          for (let e: Element | null = el; e && e.tagName !== "TBODY"; e = e.parentElement) {
            parts.unshift(e.tagName.toLowerCase() + ":" + ([...e.parentElement!.children].indexOf(e) + 1));
          }
          return "tbody/" + parts.join("/");
        }) : selector;
      findings.push(`${violation.id}:${element}`);
    }
  }
  await test.info().attach(`${state}-axe-raw`, { body: JSON.stringify(axe.violations), contentType: "application/json" });
  await evidence(page, state, "axe", findings, state === "users-pending" ? "P1" : undefined);
  if (sweep) await keyboardSweep(page, state);
}

/** AA is entirely hidden; partial occlusion is AAA information, never mixed into the AA failure list.
 * Hit testing cannot see pointer-events:none overlays: this automation limit is recorded in the report.
 */
export async function keyboardSweep(page: Page, state: string, footer = false) {
  const menu = page.getByRole("menu");
  if (await menu.isVisible()) {
    const items = menu.getByRole("menuitem"), failures: string[] = [];
    await page.keyboard.press("Home");
    for (const item of await items.all()) {
      await expect(item).toBeFocused(); await settleFocus(page);
      if (!await item.evaluate(el => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })) failures.push(await item.innerText());
      await page.keyboard.press("ArrowDown");
    }
    // Gate 6 P2: assert actual containment instead of failing axe's hidden background siblings.
    for (let i = 0; i < 3; i++) { await tab(page); expect(await menu.evaluate(el => el.contains(document.activeElement))).toBe(true); }
    await evidence(page, state, "2.4.11", failures);
    return;
  }
  const dialog = page.getByRole("dialog").filter({ visible: true });
  const root = await dialog.count() ? dialog.last() : footer ? page.locator("#content") : page.locator("body");
  const coarse = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
  const expected = await root.locator('a[href],button,input,select,textarea,summary,[tabindex="0"]').evaluateAll(nodes => nodes.filter(e => {
    const el = e as HTMLElement;
    return el.tabIndex >= 0 && !el.matches(':disabled,input[type="hidden"],[data-radix-focus-guard]') && !el.closest('[inert],[aria-hidden="true"]') && el.checkVisibility({ visibilityProperty: true }) &&
      !(el instanceof HTMLInputElement && el.type === "radio" && !el.checked && document.querySelector(`input[type="radio"][name="${el.name}"]:checked`));
  }).map((el, i) => { el.setAttribute("data-w27-tab", String(i)); return String(i); }));
  const start = footer ? page.locator("h1") : root;
  if (footer) await page.evaluate(() => scrollTo(0, 0));
  await start.evaluate(el => { const old = el.getAttribute("tabindex"); (el as HTMLElement).tabIndex = -1; (el as HTMLElement).focus(); if (old === null) el.removeAttribute("tabindex"); else el.setAttribute("tabindex", old); });
  const visited: string[] = [], entirely: string[] = [], partially: unknown[] = [], stops: unknown[] = [], pointerChanges: string[] = [];
  for (let i = 0; i < expected.length + 5; i++) {
    await tab(page); await settleFocus(page);
    const stop = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const target = el instanceof HTMLInputElement && ["checkbox", "radio"].includes(el.type) ? el.closest("label") || el : el;
      const r = target.getBoundingClientRect();
      const labelled = el.getAttribute("aria-labelledby")?.split(" ").map(id => document.getElementById(id)?.textContent).join(" ");
      const label = el.getAttribute("aria-label") || el.id || labelled || (el instanceof HTMLInputElement ? [...el.labels ?? []].map(l => l.textContent?.trim()).join(" ") : el.textContent?.trim()) || el.tagName;
      const points = [0.15, 0.5, 0.85].flatMap(x => [0.15, 0.5, 0.85].map(y => [r.x + r.width * x, r.y + r.height * y]));
      let visible = 0; const covers: string[] = []; let footer = false;
      for (const [x, y] of points) {
        let hit = document.elementFromPoint(x!, y!);
        if (hit && target.contains(hit)) { visible++; continue; }
        while (hit && hit !== document.body) {
          if (["fixed", "sticky"].includes(getComputedStyle(hit).position) && !hit.contains(el)) {
            covers.push(hit.className);
            footer ||= hit.closest("form") === el.closest("form") && !!hit.querySelector('button[type="submit"]');
            break;
          }
          hit = hit.parentElement;
        }
      }
      return { id: el.getAttribute("data-w27-tab"), label: label.replace(/\s+/g, " ").trim(), visible, covers, footer, coarse: matchMedia("(pointer: coarse)").matches, rect: { x: r.x, y: r.y, w: r.width, h: r.height } };
    });
    if (stop.id === null) continue;
    if (visited.includes(stop.id)) break;
    visited.push(stop.id); stops.push(stop);
    if (stop.coarse !== coarse) pointerChanges.push(stop.label);
    if (stop.visible === 0) entirely.push(stop.label + (stop.footer ? " (FormFooter)" : " (other obstruction/offscreen)"));
    else if (stop.covers.length) partially.push(stop);
    if (visited.length === expected.length) break;
  }
  await test.info().attach(`${state}-keyboard`, { body: JSON.stringify({ expected, visited, stops, entirely, partially, coarse, pointerChanges }), contentType: "application/json" });
  // S1: a pointer-mode change alters touch geometry; report the invalid emulation before comparing the ledger.
  expect(pointerChanges, `${state}: pointer emulation preserved through keyboard sweep`).toEqual([]);
  await evidence(page, state, "2.4.11", entirely, footer ? "P6" : undefined);
  expect(visited.length, `${state}: every native stop reached`).toBe(expected.length);
  const first = expected.indexOf(visited[0] ?? "");
  expect(visited, `${state}: reading order`).toEqual([...expected.slice(first), ...expected.slice(0, first)]);
}

/** 24px/spacing, or 44px touch. P3b baseline list rows retain 24px checks; their 36px touch exception is in the ledger. */
export async function targets(page: Page, controls: Locator, state: string, touch: boolean, listRows = false) {
  expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches), `${state}: pointer emulation preserved`).toBe(touch);
  const min = touch && !listRows ? 44 : 24;
  const measurements = await controls.evaluateAll((nodes, min) => {
    const visible = (e: Element) => e.checkVisibility({ visibilityProperty: true }) && !e.closest('[inert],[aria-hidden="true"]');
    const box = (e: Element) => {
      const r = e.getBoundingClientRect(), p = getComputedStyle(e, "::before"), expanded = p.content !== "none" && p.position === "absolute";
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: Math.max(r.width, expanded ? parseFloat(p.width) || 0 : 0), h: Math.max(r.height, expanded ? parseFloat(p.height) || 0 : 0) };
    };
    const others = [...document.querySelectorAll('a[href],button,input,select,textarea,[role="option"],[role="menuitem"],[role="tab"]')].filter(visible).map(e => e instanceof HTMLInputElement && ["checkbox", "radio"].includes(e.type) ? e.closest("label") || e : e);
    return nodes.filter(visible).map(el => {
      const b = box(el), spacing = others.every(other => {
        if (other === el || other.contains(el) || el.contains(other)) return true;
        const o = box(other);
        if (o.w < 24 || o.h < 24) return Math.hypot(b.x - o.x, b.y - o.y) >= 24;
        return Math.hypot(Math.max(Math.abs(b.x - o.x) - o.w / 2, 0), Math.max(Math.abs(b.y - o.y) - o.h / 2, 0)) >= 12;
      });
      return { label: el.getAttribute("aria-label") || el.textContent?.trim() || el.tagName, ...b,
        wcag24: (b.w >= 24 && b.h >= 24) || spacing,
        pass: (b.w >= min && b.h >= min) || (min === 24 && spacing) };
    });
  }, min);
  expect(measurements.length).toBeGreaterThan(0);
  await test.info().attach(`${state}-targets`, { body: JSON.stringify(measurements), contentType: "application/json" });
  // A failed project touch minimum must not leave the separate WCAG spacing measurement untested.
  await evidence(page, state, "2.5.8", measurements.filter(m => !m.wcag24).map(m => m.label));
  if (min === 44) await evidence(page, state, "44px-touch", measurements.filter(m => !m.pass).map(m => m.label), state.startsWith("waiting-incomplete") ? "P3c" : undefined);
  const labels: string[] = [], hits: string[] = [];
  for (const control of await controls.all()) {
    if (!await control.isVisible()) continue;
    await control.scrollIntoViewIfNeeded();
    const misses = await control.evaluate((el, min) => {
      if (el.matches(":disabled,[aria-disabled=true]")) return [];
      const r = el.getBoundingClientRect(), p = getComputedStyle(el, "::before");
      const w = Math.max(r.width, p.content !== "none" ? parseFloat(p.width) || 0 : 0), h = Math.max(r.height, p.content !== "none" ? parseFloat(p.height) || 0 : 0);
      if (w < min || h < min) return [];
      // WCAG's 24px square need not be centred on the DOM box (a neighbour's pseudo area may shift it).
      // P3b's baseline list rows retain this minimum check; the project 44px rule remains centred.
      if (min === 24 && [r.x + 12, r.x + r.width / 2, r.right - 12].some(cx =>
        [r.y + 12, r.y + r.height / 2, r.bottom - 12].some(cy =>
          [-11, 0, 11].every(x => [-11, 0, 11].every(y => el.contains(document.elementFromPoint(cx + x, cy + y))))))) return [];
      return [...new Set([-1, 0, 1].flatMap(x => [-1, 0, 1].flatMap(y => {
        const hit = document.elementFromPoint(r.x + r.width / 2 + x * (min / 2 - 1), r.y + r.height / 2 + y * (min / 2 - 1));
        if (hit && el.contains(hit)) return [];
        const control = hit?.closest('button,a,[role="option"],[role="menuitem"]');
        return [control?.getAttribute("aria-label") || control?.textContent?.trim() || hit?.tagName || "offscreen"];
      })))];
    }, min);
    for (const miss of misses) hits.push(`${await control.getAttribute("aria-label") || await control.innerText()} -> ${miss}`);
    const label = await control.evaluate(el => {
      if (el instanceof HTMLInputElement) return [...el.labels ?? []].map(l => l.textContent).join(" ").trim()
        || (el.matches(":placeholder-shown") ? el.placeholder : "");
      const copy = el.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('[aria-hidden="true"],[data-slot="count-badge"],kbd,svg').forEach(n => n.remove());
      return copy.textContent?.replace(/\s+/g, " ").trim() ?? "";
    });
    if (label) try { await expect(control).toHaveAccessibleName(new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), { timeout: 1 }); }
    catch { labels.push(`${label}: ${await control.ariaSnapshot()}`); }
  }
  await evidence(page, state, "target-hit-area", hits, state === "users-bulk" && touch ? "P3a" : undefined);
  await evidence(page, state, "2.5.3", labels);
}

export async function reflow(page: Page, state: string) {
  // S1: caller owns a dedicated 320px context; never resize a live touch flow.
  expect(page.viewportSize()?.width).toBe(320);
  await settleAnimations(page);
  const size = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: innerWidth }));
  await evidence(page, state, "1.4.10", size.scroll > 320 || size.inner > 320 ? [JSON.stringify(size)] : []);
}

export async function notBody(page: Page, state = "after-action", known?: DefectId) {
  await settleFocus(page);
  if (known) await page.waitForTimeout(600); // P5a was triaged after dialog close/restore finished.
  else {
    try { await expect.poll(() => page.evaluate(() => document.activeElement?.tagName), { timeout: 1000 }).not.toBe("BODY"); }
    catch { /* Report the settled observation below, without converting other failures to known defects. */ }
  }
  await evidence(page, state, "2.4.3", await page.evaluate(() => document.activeElement === document.body) ? ["BODY"] : [], known);
}

export async function paletteReference(page: Page, state: string) {
  const input = page.getByRole("combobox"), selected = page.locator('[role="option"][aria-selected="true"]');
  await expect(selected).toHaveCount(1);
  const id = await selected.getAttribute("id"), active = await input.getAttribute("aria-activedescendant");
  await evidence(page, state, "4.1.2", active === id ? [] : [active === null ? "null" : `wrong:${active}`], "P4");
}
