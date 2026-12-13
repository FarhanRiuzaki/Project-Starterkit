import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { localSftp } from "../../../api/test/helpers/report-sftp";
import { AUTH_STATE } from "./global-setup";
import { axeSerious, csrfOf, expectNoHorizontalScroll } from "./helpers";

test.use({ storageState: AUTH_STATE, reducedMotion: "reduce" });
test("confirms a manual delivery, checks a lost reply and confirms a new send", async ({ page }, info) => {
  test.setTimeout(90_000);
  const remote = await localSftp(),
    nextRemote = await localSftp();
  try {
    remote.state.mode = "loseReply";
    if (info.project.name === "mobile") await page.setViewportSize({ width: 360, height: 800 });
    const { items } = await (await page.request.get("/api/spaces?q=Demo")).json();
    const space = items.find((s: { code: string }) => s.code === "demo").id;
    const root = "/spaces/" + space + "/reports",
      base = "/api" + root;
    await page.goto(root + "/destinations");
    await page.getByRole("button", { name: "New destination" }).click();
    const dialog = page.getByRole("dialog", { name: "New destination" }),
      name = "Loopback " + info.project.name;
    for (const [label, value] of [
      ["Destination name", name],
      ["Hostname", nextRemote.input.host],
      ["Port", String(nextRemote.input.port)],
      ["Remote directory", nextRemote.input.directory],
      ["Username", nextRemote.input.username],
      ["SHA-256 host key", nextRemote.input.fingerprint],
      ["Password", nextRemote.input.password],
    ]) {
      await dialog
        .locator("input")
        .and(dialog.getByLabel(label!, { exact: false }))
        .fill(value!);
    }
    await dialog.getByRole("button", { name: "Save destination" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
    await expectNoHorizontalScroll(page);
    const headers = { "x-csrf-token": await csrfOf(page) };
    const destinations = base + "/destinations";
    const { items: choices } = await (await page.request.get(destinations + "?q=" + encodeURIComponent(name))).json();
    const current = choices.find((d: { name: string }) => d.name === name);
    const duplicate = await page.request.post(destinations, { headers, data: { ...nextRemote.input, name } });
    expect(duplicate.status()).toBe(201);
    const duplicateId = (await duplicate.json()).id;
    const templates = await (await page.request.get(base + "/templates")).json();
    const template = templates.items.find((t: { name: string }) => t.name === "Space roster");
    const result = await page.request.post(base + "/files", {
      headers,
      data: { templateId: template.id, idempotencyKey: crypto.randomUUID(), parameters: {}, masking: "masked" },
    });
    expect(result.status()).toBe(202);
    const file = await result.json();
    await expect
      .poll(async () => (await (await page.request.get(base + "/files/" + file.id)).json()).state, { timeout: 30000 })
      .toBe("ready");
    const filePath = root + "/files/" + file.id;
    expect(filePath).toHaveLength(95);
    await page.goto(filePath + "?sort=state");
    const viewName = "Delivery status";
    await page.getByRole("button", { name: "Views", exact: true }).click();
    await page.getByRole("menuitem", { name: "Save view as…" }).click();
    const view = page.getByRole("dialog", { name: "Save view" });
    await view.getByLabel("Name", { exact: true }).fill(viewName);
    await view.getByRole("button", { name: "Save view" }).click();
    await expect(view).toHaveCount(0);
    await page.goto(filePath);
    await page.getByRole("button", { name: "Views", exact: true }).click();
    await page.getByRole("menuitemradio", { name: viewName }).click();
    await expect(page).toHaveURL((url) => url.pathname === filePath && url.searchParams.get("sort") === "state");

    const open = page.getByRole("button", { name: "Send file", exact: true });
    const confirm = page.getByRole("dialog", { name: "Send this file?" });
    const choice = confirm.getByLabel("Destination", { exact: true });
    const submit = confirm.getByRole("button", { name: "Confirm send" });
    const sends = async () => (await (await page.request.get(base + "/sends?fileId=" + file.id)).json()).items;
    await open.click();
    for (const id of [current.id, duplicateId]) {
      const label = await choice.locator('option[value="' + id + '"]').textContent();
      expect(label).toContain(name);
      expect(label).toContain(id);
      expect(label).toContain(nextRemote.input.directory);
    }
    await choice.selectOption(current.id);
    await confirm.getByRole("button", { name: "Cancel" }).click();
    expect(await sends()).toHaveLength(0);
    expect(remote.state.uploads).toBe(0);
    expect((await page.request.delete(destinations + "/" + duplicateId, { headers })).ok()).toBe(true);

    await open.click();
    await choice.selectOption(current.id);
    const update = (revision: number, input: typeof remote.input, name: string) =>
      page.request.patch(destinations + "/" + current.id, { headers, data: { ...input, name, revision } });
    expect((await update(1, remote.input, name)).ok()).toBe(true);
    await submit.click();
    await expect(confirm.getByText(/destination changed/i)).toBeVisible();
    await expect(submit).toBeDisabled();
    expect(nextRemote.state.uploads).toBe(0);
    expect(remote.state.uploads).toBe(0);
    expect(await sends()).toHaveLength(0);
    await choice.selectOption(current.id);
    await expect(confirm.getByText(/Revision 2/)).toContainText(remote.input.directory);

    const sendUrl = base + "/files/" + file.id + "/send";
    const lost: { key: string; id: string; status: number }[] = [];
    await page.route("**" + sendUrl, async (route) => {
      const result = await route.fetch();
      lost.push({ key: route.request().postDataJSON().idempotencyKey, id: (await result.json()).id, status: result.status() });
      await route.abort("failed");
    });
    for (const count of [1, 2]) {
      await submit.click();
      await expect.poll(() => lost.length).toBe(count);
      await expect(confirm.getByText(/server can't be reached/i)).toBeVisible();
      await expect(submit).toBeEnabled();
    }
    expect(lost[0]!.status).toBe(202);
    expect(lost[0]).toEqual(lost[1]);
    await page.unroute("**" + sendUrl);
    await confirm.getByRole("button", { name: "Cancel" }).click();
    expect(await sends()).toHaveLength(1);
    const check = page.getByRole("button", { name: "Check delivery", exact: true }).filter({ visible: true });
    await expect(check).toBeVisible({ timeout: 30000 });
    const metadata = await (await page.request.get(base + "/files/" + file.id)).json();
    expect(
      createHash("sha256")
        .update(await remote.read(metadata.filename))
        .digest("hex")
    ).toBe(metadata.checksum);
    const attempts = page.locator("details").filter({ has: page.getByText("View attempts", { exact: true }) }).filter({ visible: true }).first();
    await attempts.locator("summary").click();
    await expect(attempts.getByRole("list", { name: "Upload attempts" })).toContainText("Attempt 1 · Unknown");
    const originalHistory = (await sends())[0].attemptHistory;
    expect(originalHistory).toHaveLength(1);
    expect(originalHistory[0].outcome).toBe("unknown");
    await check.click();
    await page.getByRole("button", { name: "Confirm check" }).click();
    const again = page.getByRole("button", { name: "Send again", exact: true }).filter({ visible: true });
    await expect(again).toBeVisible({ timeout: 30000 });
    expect((await sends())[0].attemptHistory).toEqual(originalHistory);
    await expect(attempts.getByRole("list", { name: "Upload attempts" })).toContainText("Attempt 1 · Unknown");
    await expect(attempts).toContainText("Last checked");
    expect(remote.state.links).toBe(1);
    expect(remote.state.uploads).toBe(1);
    await expectNoHorizontalScroll(page);
    expect(await axeSerious(page)).toEqual([]);
    const moved = name + " recipient B";
    expect((await update(2, nextRemote.input, moved)).ok()).toBe(true);
    await again.click();
    const reconfirm = page.getByRole("dialog", { name: "Send this file again?" });
    const sendAgain = reconfirm.getByRole("button", { name: "Confirm send" });
    await expect(sendAgain).toBeDisabled();
    const freshChoice = reconfirm.getByLabel("Destination", { exact: true });
    await freshChoice.selectOption(current.id);
    await expect(reconfirm.getByText(moved, { exact: true }).filter({ visible: true }).first()).toBeVisible();
    await expect(reconfirm.getByText(/Revision 3/)).toContainText(nextRemote.input.directory);
    expect(nextRemote.state.uploads).toBe(0);
    const request = page.waitForRequest((r) => new URL(r.url()).pathname === sendUrl && r.method() === "POST");
    await sendAgain.click();
    const input = (await request).postDataJSON();
    expect(input.idempotencyKey).not.toBe(lost[0]!.key);
    expect(input.destinationRevision).toBe(3);
    await expect.poll(async () => (await sends()).map((s: { state: string }) => s.state), { timeout: 30000 }).toEqual(["sent", "unknown"]);
    expect(remote.state.links).toBe(1);
    expect(nextRemote.state.links).toBe(1);
    expect(
      createHash("sha256")
        .update(await nextRemote.read(metadata.filename))
        .digest("hex")
    ).toBe(metadata.checksum);
    await page.goto(root + "/destinations");
    await page
      .getByRole("button", { name: "Actions for " + moved })
      .filter({ visible: true })
      .click();
    await page.getByRole("menuitem", { name: "Edit destination" }).click();
    const edit = page.getByRole("dialog", { name: "Edit destination" });
    await expect(edit.getByLabel("Username")).toHaveValue("");
    await expect(edit.locator('input[name="password"]')).toHaveValue("");
    await edit.getByLabel("Destination name").fill(name + " updated");
    await edit.getByRole("button", { name: "Save destination" }).click();
    await page
      .getByRole("button", { name: "Actions for " + name + " updated" })
      .filter({ visible: true })
      .click();
    await page.getByRole("menuitem", { name: "Delete destination" }).click();
    await page.getByRole("dialog", { name: "Delete destination?" }).getByRole("button", { name: "Delete destination" }).click();
    await expect(page.getByText(name + " updated", { exact: true })).toHaveCount(0);
  } finally {
    await Promise.all([remote.close(), nextRemote.close()]);
  }
});

test("generate from the report library and download the ready file in the same dialog", async ({ page }) => {
  const { items } = await (await page.request.get("/api/spaces?q=Demo")).json();
  const space = items.find((s: { code: string }) => s.code === "demo").id;
  const root = "/spaces/" + space + "/reports";
  await page.goto(root);
  await page.getByRole("button", { name: "Generate report", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "Report design" }).selectOption({ label: "Space roster" });
  await expect(dialog.getByText(/Version [0-9]+ · CSV/)).toBeVisible();
  await dialog.getByRole("button", { name: "Make report" }).click();
  const download = dialog.getByRole("link", { name: "Download file" });
  await expect(download).toBeVisible({ timeout: 30_000 });
  const response = await page.request.get((await download.getAttribute("href"))!);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-disposition"]).toMatch(/attachment/);
  await expectNoHorizontalScroll(page);
  await dialog.getByRole("link", { name: "File details" }).click();
  await expect(page).toHaveURL(new RegExp(root + "/files/"));
  await expect(page.getByRole("link", { name: "Download file" })).toBeVisible();
});

test("an active design opens with its read-only sample before editing", async ({ page }) => {
  const { items } = await (await page.request.get("/api/spaces?q=Demo")).json();
  const space = items.find((s: { code: string }) => s.code === "demo").id;
  const root = "/spaces/" + space + "/reports";
  const designs = await (await page.request.get("/api" + root + "/templates?q=Space%20roster")).json();
  const design = designs.items.find((t: { name: string }) => t.name === "Space roster");
  await page.goto(root + "/templates/" + design.id);
  await expect(page.getByRole("heading", { name: "Space roster", level: 1 })).toBeVisible();
  const sample = page.getByRole("region", { name: "Sample preview" });
  await expect(sample.getByText(/records? scanned/)).toBeVisible();
  await expect(sample.getByRole("columnheader", { name: /Display name/ })).toBeVisible();
  await expect(sample.getByRole("button", { name: /Report settings/ })).toHaveCount(0);
  await expectNoHorizontalScroll(page);
});

test("save a named report and generate it again from My reports", async ({ page }, info) => {
  const { items } = await (await page.request.get("/api/spaces?q=Demo")).json();
  const space = items.find((s: { code: string }) => s.code === "demo").id;
  const root = "/spaces/" + space + "/reports", name = "My roster " + info.project.name;
  await page.goto(root);
  await page.getByRole("button", { name: "Add report" }).click();
  const add = page.getByRole("dialog", { name: "Add report" });
  await add.getByLabel("Report name").fill(name);
  await add.getByLabel("Report design").selectOption({ label: "Space roster" });
  await add.getByRole("button", { name: "Save report" }).click();
  await expect(add).toHaveCount(0);
  await page.reload();
  const row = page.getByRole("row").filter({ hasText: name }).first();
  await row.getByRole("button", { name: "Generate", exact: true }).click();
  const run = page.getByRole("dialog", { name: "Generate report" });
  await expect(run.getByText(new RegExp(name))).toBeVisible();
  await run.getByRole("button", { name: "Make report" }).click();
  const result = page.getByRole("dialog", { name: "Report file" });
  await expect(result.getByRole("link", { name: "Download file" })).toBeVisible({ timeout: 30_000 });
  await result.getByRole("button", { name: "Close", exact: true }).last().click();
  await row.getByRole("button", { name: "Actions for " + name }).click();
  await page.getByRole("menuitem", { name: "Remove report" }).click();
  await page.getByRole("dialog", { name: "Remove saved report?" }).getByRole("button", { name: "Remove report" }).click();
  await expect(page.getByRole("table", { name: "My reports" }).getByText(name)).toHaveCount(0);
  await expect(page.getByRole("link", { name, exact: true }).first()).toBeVisible();
});
