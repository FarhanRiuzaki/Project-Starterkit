import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { AUTH_STATE, SCRATCH } from "./global-setup";
import { axeSerious, expectNoHorizontalScroll } from "./helpers";

test.use({ storageState: AUTH_STATE, reducedMotion: "reduce" });

async function mappingExample(page: Page) {
  await page.goto("/ds/forms#ds-compositions");
  const example = page.getByRole("region", { name: "Field mapping example", exact: true });
  await expect(example.getByRole("list", { name: "Field mappings" })).toBeVisible();
  return example;
}

async function activate(control: Locator) {
  await control.focus();
  await control.press("Space");
}

test("the editor accepts a column and reorders it by keyboard", async ({ page }, info) => {
  await page.goto("/ds/data#ds-data");
  await activate(page.getByRole("button", { name: "Open editor example" }));
  const editor = page.getByRole("dialog", { name: "Arrange sample columns" });
  const catalog = info.project.name === "desktop"
    ? editor.getByRole("region", { name: "Data", exact: true })
    : page.getByRole("dialog", { name: "Data", exact: true });
  if (info.project.name !== "desktop") await activate(editor.getByRole("button", { name: "Data", exact: true }));
  await activate(catalog.getByRole("button", { name: "Add Date as a column" }));
  if (info.project.name !== "desktop") {
    await page.keyboard.press("Escape");
    await expect(editor.getByRole("button", { name: "Data", exact: true })).toBeFocused();
  }
  const rows = editor.getByRole("list", { name: "Items in order" }).getByRole("listitem");
  await expect(rows).toHaveCount(3);
  await expect(rows.last().getByRole("button", { name: "Date", exact: true })).toHaveAttribute("aria-pressed", "true");
  const handle = rows.last().getByRole("button", { name: /Reorder/ });
  await activate(handle);
  await handle.press("ArrowUp");
  await handle.press("Space");
  await expect(rows.nth(1).getByRole("button", { name: "Date", exact: true })).toBeVisible();
  await expectNoHorizontalScroll(page);
});

test("keyboard connection, view changes, Delete and Undo preserve the selected target", async ({ page }) => {
  const example = await mappingExample(page);
  const view = example.getByRole("radiogroup", { name: "Mapping view" });
  await view.getByRole("radio", { name: "List" }).focus();
  await page.keyboard.press("ArrowRight");
  const canvas = example.getByRole("region", { name: "Field mapping canvas" });
  await activate(canvas.getByRole("button", { name: "Use Name" }));
  const target = canvas.getByRole("button", { name: "Select Display name" });
  await activate(target);
  await expect(target).toHaveAttribute("aria-pressed", "true");
  await expect(canvas.locator(".react-flow__edge-path")).toHaveCount(1);
  await view.getByRole("radio", { name: "Canvas" }).focus();
  await page.keyboard.press("ArrowLeft");
  const list = example.getByRole("list", { name: "Field mappings" });
  const selected = list.getByRole("button", { name: "Select Display name" });
  const source = list.getByRole("combobox", { name: "Source for Display name" });
  await expect(selected).toHaveAttribute("aria-pressed", "true");
  await expect(source).toHaveValue("staff.name");
  await list.getByRole("button", { name: "Remove mapping for Display name" }).press("Delete");
  await expect(source).toHaveValue("");
  await expect(selected).toBeFocused();
  await activate(example.getByRole("button", { name: "Undo", exact: true }));
  await expect(source).toHaveValue("staff.name");
  await expect(selected).toHaveAttribute("aria-pressed", "true");
});

test("touch can pan and connect in Canvas, then return to List to undo", async ({ page, context, isMobile }) => {
  test.skip(!isMobile, "uses the phone touch viewport");
  await page.setViewportSize({ width: 360, height: 800 });
  const example = await mappingExample(page);
  await example.getByRole("radio", { name: "Canvas" }).tap();
  const canvas = example.getByRole("region", { name: "Field mapping canvas" });
  await canvas.getByRole("button", { name: "Use Team" }).tap();
  const pane = canvas.locator(".react-flow__pane");
  await pane.scrollIntoViewIfNeeded();
  const box = (await pane.boundingBox())!;
  const start = box.x + box.width - 12;
  const y = box.y + box.height - 48;
  const touch = await context.newCDPSession(page);
  try {
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: start, y }] });
    for (let step = 1; step <= 12; step++) {
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchMove", touchPoints: [{ x: start - (box.width - 24) * step / 12, y }],
      });
    }
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } finally {
    await touch.detach();
  }
  await canvas.getByRole("button", { name: "Select Display name" }).tap();
  await example.getByRole("radio", { name: "List" }).tap();
  const source = example.getByRole("combobox", { name: "Source for Display name" });
  await expect(source).toHaveValue("staff.team");
  await example.getByRole("button", { name: "Undo", exact: true }).tap();
  await expect(source).toHaveValue("");
  await expectNoHorizontalScroll(page);
});

test("a failed canvas chunk leaves an editable list", async ({ page }) => {
  const dist = process.env.NEXT_DIST_DIR?.trim() || ".next-e2e";
  const directory = path.resolve(import.meta.dirname, "../..", dist, "static/chunks");
  const chunks = readdirSync(directory).filter(file =>
    file.endsWith(".js") && readFileSync(path.join(directory, file), "utf8").includes("react-flow__attribution"));
  expect(chunks.length).toBeGreaterThan(0);
  const aborted: string[] = [];
  for (const file of chunks) await page.route(`**/${file}*`, route => {
    aborted.push(file);
    return route.abort();
  });
  const example = await mappingExample(page);
  expect(aborted).toEqual([]);
  await activate(example.getByRole("radio", { name: "Canvas" }));
  await expect(example.getByText("The canvas couldn't load. Use the mapping list below.")).toBeVisible();
  expect(aborted.length).toBeGreaterThan(0);
  const source = example.getByRole("combobox", { name: "Source for Display name" });
  await source.selectOption("staff.team");
  await expect(source).toHaveValue("staff.team");
});

test("a delayed JSON preview refresh preserves the focused source editor", async ({ page }) => {
  const example = await mappingExample(page);
  const preview = example.getByRole("region", { name: "Mapping preview" });
  await expect(preview).toHaveText("[]");
  const source = example.getByRole("combobox", { name: "Source for Display name" });
  await source.focus();
  await source.selectOption("staff.team");
  await expect(preview).toContainText('"sourceKey": "staff.team"');
  await expect(source).toBeFocused();
});

test("retry saves a newer queued edit using the last acknowledged revision", async ({ page }) => {
  const example = await mappingExample(page);
  const source = example.getByRole("combobox", { name: "Source for Display name" });
  const save = example.getByRole("group", { name: "Draft saving" });
  const status = save.getByRole("status");
  await activate(save.getByRole("button", { name: "Fail next save" }));
  await source.selectOption("staff.name");
  await expect(status).toContainText("Saving draft");
  await source.selectOption("staff.team");
  await expect(status).toContainText("Couldn't save draft");
  await expect(status).toContainText("Revision 1");
  await expect(source).toHaveValue("staff.team");
  await activate(save.getByRole("button", { name: "Retry save" }));
  await expect(save.getByRole("heading", { name: "Draft saving" })).toBeFocused();
  await expect(status).toContainText("Saved · Revision 2");
  await expect(save.getByRole("region", { name: "Saved mapping" })).toContainText('"sourceKey": "staff.team"');
});

test("stale revision keeps a copy of the latest local draft and can reload the saved draft", async ({ page, context }) => {
  const example = await mappingExample(page);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const source = example.getByRole("combobox", { name: "Source for Display name" });
  const save = example.getByRole("group", { name: "Draft saving" });
  const status = save.getByRole("status");
  await activate(save.getByRole("button", { name: "Simulate another save" }));
  await source.selectOption("staff.name");
  await expect(status).toContainText("A newer revision is available");
  await expect(status).toContainText("Revision 1");
  await source.selectOption("staff.team");
  await activate(save.getByRole("button", { name: "Copy local draft" }));
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('"sourceKey": "staff.team"');
  await activate(save.getByRole("button", { name: "Reload saved draft" }));
  await expect(status).toContainText("Saved · Revision 2");
  await expect(source).toHaveValue("staff.name");
  await expect(save.getByRole("region", { name: "Saved mapping" })).toContainText('"sourceKey": "staff.name"');
  await source.selectOption("staff.team");
  await expect(status).toContainText("Saved · Revision 3");
});

test("two canvases have unique handle and background scopes and independent read-only selection", async ({ page }) => {
  const example = await mappingExample(page);
  await activate(example.getByRole("radio", { name: "Canvas" }));
  await activate(example.getByRole("button", { name: "Show read-only comparison" }));
  const editable = example.getByRole("region", { name: "Field mapping canvas" }).first();
  const readOnly = example.getByRole("region", { name: "Read-only mapping" }).getByRole("region", { name: "Field mapping canvas" });
  await expect(readOnly.getByRole("button", { name: "Use Name" })).toBeDisabled();
  await expect(readOnly.getByRole("button", { name: "Source handle for Name" })).toBeDisabled();
  const canvasIds = await Promise.all([editable, readOnly].map(canvas =>
    canvas.locator(".react-flow").evaluate(element => ({
      flow: element.id,
      background: element.querySelector("pattern")?.id,
      handle: element.querySelector(".react-flow__handle")?.getAttribute("data-id"),
    }))));
  for (const key of ["flow", "background", "handle"] as const) {
    expect(canvasIds[0]![key]).toBeTruthy();
    expect(canvasIds[1]![key]).toBeTruthy();
    expect(canvasIds[0]![key]).not.toEqual(canvasIds[1]![key]);
  }
  const readOnlyTarget = readOnly.getByRole("button", { name: "Select Display name" });
  await activate(readOnlyTarget);
  await readOnlyTarget.press("Delete");
  await expect(readOnlyTarget).toHaveAttribute("aria-pressed", "true");
  await expect(readOnly.locator(".react-flow__edge-path")).toHaveCount(1);
  await expect(editable.getByRole("button", { name: "Select Display name" })).toHaveAttribute("aria-pressed", "false");
  await activate(editable.getByRole("button", { name: "Source handle for Team" }));
  await activate(editable.getByRole("button", { name: "Target handle for Display name" }));
  await expect(editable.locator(".react-flow__edge-path")).toHaveCount(1);
  await expect(editable.getByRole("button", { name: "Select Display name" })).toHaveAttribute("aria-pressed", "true");
  await expect(readOnly.locator(".react-flow__edge-path")).toHaveCount(1);
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`${colorScheme} mapping and preview have contrast and fit the page`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme });
    const example = await mappingExample(page);
    await expect(example.getByRole("region", { name: "Mapping preview" })).toBeVisible();
    await expect(page.locator("html")).toHaveClass(colorScheme === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b)/);
    await expectNoHorizontalScroll(page);
    await activate(example.getByRole("radio", { name: "Canvas" }));
    await expect(example.getByRole("region", { name: "Field mapping canvas" })).toBeVisible();
    await expectNoHorizontalScroll(page);
    expect(await axeSerious(page)).toEqual([]);
    await example.screenshot({ path: path.join(SCRATCH, `mapping-${info.project.name}-${colorScheme}.png`), animations: "disabled", scale: "css" });
    if (info.project.name === "mobile") {
      await page.setViewportSize({ width: 360, height: 800 });
      await expectNoHorizontalScroll(page);
      await activate(example.getByRole("radio", { name: "List" }));
      await expectNoHorizontalScroll(page);
    }
  });
}

test("reduced motion resets the canvas without animated travel", async ({ page }) => {
  const example = await mappingExample(page);
  await expect(example.getByRole("region", { name: "Mapping preview" })).toBeVisible();
  await activate(example.getByRole("radio", { name: "Canvas" }));
  const canvas = example.getByRole("region", { name: "Field mapping canvas" });
  const viewport = canvas.locator(".react-flow__viewport");
  const initial = await viewport.evaluate(el => getComputedStyle(el).transform);
  await activate(canvas.getByRole("button", { name: "Zoom in" }));
  await expect.poll(() => viewport.evaluate(el => getComputedStyle(el).transform)).not.toBe(initial);
  const frames = await canvas.getByRole("button", { name: "Reset layout" }).evaluate(button => new Promise<string[]>(resolve => {
    const viewport = button.closest("section")!.querySelector(".react-flow__viewport")!;
    const frames: string[] = [];
    function capture() {
      frames.push(getComputedStyle(viewport).transform);
      if (frames.length < 8) requestAnimationFrame(capture);
      else resolve(frames);
    }
    (button as HTMLButtonElement).click();
    requestAnimationFrame(capture);
  }));
  expect(frames).toEqual(Array<string>(8).fill(initial));
});
