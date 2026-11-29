import { expect, test } from "@playwright/test";
import { ageReauth, SEED, settleAnimations, signIn } from "./helpers";

/**
 * Connecting Google adds a way to sign in, so a session that hasn't proved the user within 10 minutes asks for the
 * password first, in a dialog (a bottom sheet on the phone). Runs on the desktop and mobile projects; each run connects
 * and then disconnects, so the seed stays as it was.
 */
test("connect Google from an older session asks for the password, then goes through the provider", async ({ page }, info) => {
  await signIn(page, "viewer@example.com");
  await expect(page).toHaveURL("/");
  ageReauth("viewer@example.com");
  await page.goto("/me/security");
  const google = page.getByRole("listitem").filter({ hasText: /^Google/ }); // not the toast ("Connected Google.")
  await expect(google).toContainText("Not connected");
  await google.getByRole("button", { name: "Connect Google" }).click();

  const dialog = page.getByRole("dialog", { name: "Connect Google" });
  await expect(dialog).toBeVisible();
  if (info.project.name === "mobile") {
    // Below 768 px the dialog is a bottom sheet: full width, flush with the bottom edge (measured once it stops sliding).
    await settleAnimations(page);
    const box = (await dialog.boundingBox())!;
    const view = page.viewportSize()!;
    expect(Math.round(box.width)).toBe(view.width);
    expect(Math.round(box.y + box.height)).toBe(view.height);
  }
  const password = dialog.getByLabel("Password", { exact: true }); // not the field's "Show password" toggle
  await password.fill("Wrong-password-1");
  await dialog.getByRole("button", { name: "Connect Google" }).click();
  await expect(dialog.getByRole("alert")).toContainText("The current password is wrong.");
  await expect(password).toBeFocused();
  await password.fill(SEED.password);
  await dialog.getByRole("button", { name: "Connect Google" }).click(); // reauth, then the mock provider's round trip

  await expect(page.getByText("Connected Google.")).toBeVisible();
  await expect(page).toHaveURL("/me/security");
  await google.getByRole("button", { name: "Disconnect Google" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Disconnect Google" }).click();
  await expect(google).toContainText("Not connected");
});

/**
 * WCAG 2.4.3 (W2-9 B2): the dialog has no Radix trigger, so Cancel and Escape left focus on the body; they return it to
 * Connect Google. Phone 390 × 844 on the mobile project, 1024 × 768 on the desktop project.
 */
test("Cancel and Escape in the password dialog return focus to Connect Google", async ({ page }, info) => {
  if (info.project.name === "desktop") await page.setViewportSize({ width: 1024, height: 768 });
  await signIn(page, "viewer@example.com");
  await expect(page).toHaveURL("/");
  ageReauth("viewer@example.com");
  await page.goto("/me/security");
  const connect = page.getByRole("listitem").filter({ hasText: /^Google/ }).getByRole("button", { name: "Connect Google" });
  const dialog = page.getByRole("dialog", { name: "Connect Google" });
  for (const how of ["Cancel", "Escape"] as const) {
    await connect.click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("Password", { exact: true })).toBeFocused();
    if (how === "Cancel") await dialog.getByRole("button", { name: "Cancel", exact: true }).click(); else await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(connect, how).toBeFocused();
    await page.waitForTimeout(600); // nothing takes it away afterwards
    await expect(connect, `${how}, 600 ms later`).toBeFocused();
  }
});
