import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { AUTH_STATE } from "./global-setup";
import { settleAnimations } from "./helpers";

test.use({ storageState: AUTH_STATE });
for (const reduced of [false, true]) test(`global badges and toast interactions in ${reduced ? "dark reduced motion" : "light motion"}`, async ({ page }) => {
  test.setTimeout(60_000);
  const theme = reduced ? "dark" : "light";
  await page.emulateMedia({ colorScheme: theme, reducedMotion: reduced ? "reduce" : "no-preference" });
  await page.addInitScript(value => localStorage.setItem("theme", value), theme);
  await page.goto("/ds/components");
  const badges = page.locator('[data-slot="badge-examples"]');
  await expect(badges).toBeVisible();
  await badges.scrollIntoViewIfNeeded();
  await badges.getByRole("button", { name: "Change badge label" }).click();
  await expect(badges.getByRole("status")).toHaveText("In review");
  await settleAnimations(page);
  await badges.getByRole("button", { name: "Change badge label" }).click();
  await expect(badges.getByRole("status")).toHaveText("Published");
  await settleAnimations(page);
  for (const pill of await badges.locator('[data-slot="badge"]').all()) {
    expect(await pill.evaluate(el => parseFloat(getComputedStyle(el).borderRadius))).toBeGreaterThanOrEqual(9999);
  }
  expect((await new AxeBuilder({ page }).include('[data-slot="badge-examples"]').analyze()).violations).toEqual([]);
  await badges.screenshot({ path: test.info().outputPath("badges.png") });

  await page.goto("/ds/feedback");
  await page.getByRole("button", { name: "Promise toast", exact: true }).click();
  const loading = page.locator('[data-sonner-toast][data-type="loading"]');
  await expect(loading).toContainText("Saving example");
  const sameToast = await loading.elementHandle();
  await expect(page.locator('[data-sonner-toast][data-type="success"]')).toContainText("Example saved");
  expect(await sameToast!.evaluate(el => el.isConnected && el.getAttribute("data-type") === "success")).toBe(true);
  await page.locator('[data-sonner-toast][data-type="success"]').getByRole("button", { name: "Close toast" }).click();
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);

  await page.getByRole("button", { name: "Success toast", exact: true }).click();
  await page.getByRole("button", { name: "Warning toast", exact: true }).click();
  await page.getByRole("button", { name: "Error toast", exact: true }).click();
  const stack = page.locator('[data-sonner-toaster]');
  await expect(stack.locator('[data-sonner-toast]')).toHaveCount(3);
  await stack.locator('[data-front="true"]').getByRole("button", { name: "Close toast" }).focus();
  await expect(stack.locator('[data-front="true"]')).toHaveAttribute("data-expanded", "true");
  // Beyond the default 4 seconds: focus must pause the timers, including the older stacked messages.
  await page.waitForTimeout(4200);
  await expect(stack.locator('[data-sonner-toast]')).toHaveCount(3);
  await settleAnimations(page);
  expect((await new AxeBuilder({ page }).include('[data-sonner-toaster]').analyze()).violations).toEqual([]);
  await page.screenshot({ path: test.info().outputPath("toast-stack.png") });
  for (let i = 0; i < 3; i++) {
    await stack.locator('[data-sonner-toast][data-front="true"]').getByRole("button", { name: "Close toast" }).click();
    await expect(stack.locator('[data-sonner-toast]')).toHaveCount(2 - i);
  }
  await expect(stack.locator('[data-sonner-toast]')).toHaveCount(0);
  await page.getByRole("button", { name: "Undo toast", exact: true }).click();
  await page.locator('[data-sonner-toast]').getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: "Example restored" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
