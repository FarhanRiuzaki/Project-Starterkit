import { expect, type Page, type Route, test } from "@playwright/test";
import { AUTH_STATE } from "./global-setup";
import { csrfOf } from "./helpers";

/**
 * WCAG 2.4.3 on the form pages (W2-9 B1): the submit took the native disabled while the save ran (New project: its
 * footer sat inside the busy fieldset), so focus fell to the body for the whole wait and stayed there after a failure.
 * Now the submit is `Button pending`: it keeps focus, says busy, ignores another press (one request), and after a
 * failed save focus is still on it beside the announced error, so Enter retries; a validation failure focuses the first
 * invalid field (useForm). New user and New project at 1024 × 768 (keyboard) and 390 × 844 (touch); Profile and the
 * approval rules editor at 1024. Runs in the desktop project; each size is its own context.
 */
test.use({ storageState: AUTH_STATE, reducedMotion: "reduce" });

const active = (page: Page) => page.evaluate(() => {
  const e = document.activeElement as HTMLElement | null;
  return !e || e === document.body ? "body" : (e.getAttribute("aria-label") || e.textContent || e.tagName).trim();
});

/** Holds the first request matching `method` on `path`; `release(fail)` answers 500 or lets it through. Counts them. */
async function hold(page: Page, path: string, method: string) {
  let count = 0;
  let open!: (fail: boolean) => void;
  const gate = new Promise<boolean>((r) => { open = r; });
  await page.route((u) => u.pathname === path, async (route: Route) => {
    if (route.request().method() !== method) return route.continue();
    count++;
    if (await gate) return route.fulfill({ status: 500, json: { error: { code: "internal", message: "Something went wrong on our side." } } });
    return route.continue();
  });
  return { count: () => count, release: (fail: boolean) => open(fail) };
}

type Form = { name: string; path: string; api: string; submit: string; heading: RegExp; fill: (page: Page, tag: string) => Promise<void>; cleanup: (page: Page, url: string) => Promise<void> };
const FORMS: Form[] = [
  { name: "New user", path: "/users/new", api: "/api/users", submit: "Create user", heading: /^W29 /,
    fill: async (page, tag) => {
      await page.getByRole("textbox", { name: "Name", exact: true }).fill(`W29 ${tag}`);
      await page.getByRole("textbox", { name: "Username", exact: true }).fill(`w29-${tag}`);
      await page.getByRole("textbox", { name: "Email", exact: true }).fill(`w29-${tag}@example.com`);
      await page.getByRole("button", { name: "Generate password", exact: true }).click();
    },
    cleanup: async (page, url) => { await page.request.delete(`/api/users/${url.split("/").pop()}`, { headers: { "x-csrf-token": await csrfOf(page) } }); } },
  { name: "New project", path: "/projects/new", api: "/api/projects", submit: "Create project", heading: /^W29 /,
    fill: async (page, tag) => { await page.getByRole("textbox", { name: "Name", exact: true }).fill(`W29 ${tag}`); },
    cleanup: async (page, url) => { await page.request.delete(`/api/projects/${url.split("/").pop()}`, { headers: { "x-csrf-token": await csrfOf(page) } }); } },
];

for (const [width, height, touch] of [[1024, 768, false], [390, 844, true]] as const) for (const form of FORMS) {
  test.describe(`${form.name} at ${width} px`, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch });
    const tag = `${form.name === "New user" ? "u" : "p"}${width}-${Date.now() % 1e6}`;

    test("a held save keeps focus on the submit, sends one request, and a failure leaves focus there beside the alert", async ({ page }) => {
      await page.goto(form.path);
      await form.fill(page, `${tag}a`);
      const held = await hold(page, form.api, "POST");
      const submit = page.getByRole("button", { name: form.submit, exact: true });
      if (touch) await submit.tap(); else { await submit.focus(); await page.keyboard.press("Enter"); }
      await expect.poll(held.count).toBe(1);
      for (const at of [600, 1200]) {
        await page.waitForTimeout(600);
        expect(await active(page), `focus at ${at} ms`).toBe(form.submit);
      }
      await expect(submit).toHaveAttribute("aria-busy", "true");
      await expect(submit).toHaveAttribute("aria-disabled", "true");
      await expect(submit).toHaveCSS("opacity", "0.4");
      await page.keyboard.press("Enter");
      await submit.evaluate((e) => (e as HTMLButtonElement).click());
      await page.waitForTimeout(300);
      expect(held.count(), "a second press sends nothing").toBe(1);
      held.release(true);
      await expect(page.getByRole("alert").filter({ hasText: /./ }).last()).toBeVisible();
      await expect(submit).not.toHaveAttribute("aria-busy", "true");
      expect(await active(page), "after the failure").toBe(form.submit);
    });

    test("Enter in a field moves focus onto the busy submit; the save that succeeds lands on the new page's heading", async ({ page }) => {
      await page.goto(form.path);
      await form.fill(page, `${tag}b`);
      const held = await hold(page, form.api, "POST");
      await page.getByRole("textbox", { name: "Name", exact: true }).press("Enter");
      await expect.poll(held.count).toBe(1);
      await page.waitForTimeout(600);
      expect(await active(page)).toBe(form.submit);
      held.release(false);
      await expect(page).toHaveURL(/\/(users|projects)\/[0-9a-f-]{36}$/);
      await expect(page.getByRole("heading", { level: 1, name: form.heading })).toBeFocused();
      await form.cleanup(page, page.url());
    });

    test("a submit that fails validation focuses the first invalid field and sends nothing", async ({ page }) => {
      await page.goto(form.path);
      let sent = 0;
      page.on("request", (r) => { if (r.method() === "POST" && new URL(r.url()).pathname === form.api) sent++; });
      const submit = page.getByRole("button", { name: form.submit, exact: true });
      if (touch) await submit.tap(); else { await submit.focus(); await page.keyboard.press("Enter"); }
      await expect(page.getByRole("textbox", { name: "Name", exact: true })).toBeFocused();
      expect(sent).toBe(0);
    });
  });
}

test("Profile: a held save keeps focus on Save profile, one request; after a failure and after success it is still there", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto("/me");
  const name = page.getByRole("textbox", { name: "Name", exact: true });
  const original = await name.inputValue();
  const submit = page.getByRole("button", { name: "Save profile", exact: true });
  for (const fail of [true, false]) {
    await name.fill(`${original} W29`);
    const held = await hold(page, "/api/me", "PATCH");
    await submit.focus();
    await page.keyboard.press("Enter");
    await expect.poll(held.count).toBe(1);
    await page.waitForTimeout(600);
    expect(await active(page), "while saving").toBe("Save profile");
    await page.keyboard.press("Enter");
    expect(held.count()).toBe(1);
    held.release(fail);
    await expect(submit).not.toHaveAttribute("aria-busy", "true");
    await page.waitForTimeout(300);
    expect(await active(page), fail ? "after the failure" : "after success").toBe("Save profile");
    await page.unroute((u) => u.pathname === "/api/me");
  }
  // put the name back
  await name.fill(original);
  await submit.click();
  await expect(submit).toHaveAttribute("aria-disabled", "true");
});

test("Approval rules editor: a held Save draft keeps focus on it, one request; a failure leaves focus there", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto("/workflows/rules?change=projects.archive");
  const other = page.getByRole("combobox", { name: /^Every (other )?change$/ });
  const options = await other.locator("option").evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value));
  const current = await other.inputValue();
  await other.selectOption(options.find((v) => v !== current)!);
  const save = page.getByRole("button", { name: "Save draft", exact: true });
  const held = await hold(page, "/api/approval-triggers/projects/archive", "PUT");
  await save.focus();
  await page.keyboard.press("Enter");
  await expect.poll(held.count).toBe(1);
  await page.waitForTimeout(600);
  expect(await active(page)).toBe("Save draft");
  await page.keyboard.press("Enter");
  expect(held.count()).toBe(1);
  held.release(true);
  await expect(save).not.toHaveAttribute("aria-busy", "true");
  expect(await active(page), "after the failure").toBe("Save draft");
});

/**
 * New project with a taken name ("Apollo", the demo seed's): Name gets focus after the failed save, every time. Name sits
 * in the fieldset that is disabled while saving; the focus used to come from a requestAnimationFrame that could run
 * before React re-enabled the field (an intermittent miss in projects.spec.ts "duplicate identifies Name"). The answer
 * is delayed and the CPU slowed 4× to widen that window; the evidence ran this 30 times.
 */
test("New project: a taken name focuses Name after the failed save, with a slow answer and a slow CPU", async ({ page }) => {
  await page.goto("/projects/new");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.route((u) => u.pathname === "/api/projects", async (route) => {
    if (route.request().method() === "POST") await new Promise((r) => setTimeout(r, 400));
    await route.continue();
  });
  const name = page.getByRole("textbox", { name: "Name", exact: true });
  await name.fill("Apollo");
  await page.getByRole("button", { name: "Create project", exact: true }).click();
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(name).toBeFocused();
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
});
