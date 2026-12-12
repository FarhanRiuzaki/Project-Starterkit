import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { localSftp } from "../../../api/test/helpers/report-sftp";
import { AUTH_STATE } from "./global-setup";
import { axeSerious, csrfOf, expectNoHorizontalScroll } from "./helpers";

test.use({ storageState: AUTH_STATE, reducedMotion: "reduce" });
test("confirms a manual delivery, checks a lost reply and confirms a new send", async ({ page }, info) => {
  test.setTimeout(90_000);
  const remote = await localSftp();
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
      ["Hostname", remote.input.host],
      ["Port", String(remote.input.port)],
      ["Remote directory", remote.input.directory],
      ["Username", remote.input.username],
      ["SHA-256 host key", remote.input.fingerprint],
      ["Password", remote.input.password],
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
    await page.goto(root + "/files/" + file.id);
    await page.getByRole("button", { name: "Send file", exact: true }).click();
    const confirm = page.getByRole("dialog", { name: "Send this file?" });
    await confirm.getByLabel("Destination", { exact: true }).selectOption({ label: name });
    await confirm.getByRole("button", { name: "Cancel" }).click();
    const sends = async () => (await (await page.request.get(base + "/sends?fileId=" + file.id)).json()).items;
    expect(await sends()).toHaveLength(0);
    expect(remote.state.uploads).toBe(0);
    await page.getByRole("button", { name: "Send file", exact: true }).click();
    await confirm.getByLabel("Destination", { exact: true }).selectOption({ label: name });
    await confirm.getByRole("button", { name: "Confirm send" }).click();
    const check = page.getByRole("button", { name: "Check delivery", exact: true }).filter({ visible: true });
    await expect(check).toBeVisible({ timeout: 30000 });
    const metadata = await (await page.request.get(base + "/files/" + file.id)).json();
    expect(
      createHash("sha256")
        .update(await remote.read(metadata.filename))
        .digest("hex")
    ).toBe(metadata.checksum);
    await check.click();
    await page.getByRole("button", { name: "Confirm check" }).click();
    const again = page.getByRole("button", { name: "Send again", exact: true }).filter({ visible: true });
    await expect(again).toBeVisible({ timeout: 30000 });
    expect(remote.state.links).toBe(1);
    expect(remote.state.uploads).toBe(1);
    await expectNoHorizontalScroll(page);
    expect(await axeSerious(page)).toEqual([]);
    await again.click();
    await page.getByRole("button", { name: "Confirm send" }).click();
    await expect
      .poll(async () => (await sends()).map((s: { state: string }) => s.state), { timeout: 30000 })
      .toEqual(["failed", "unknown"]);
    expect(remote.state.links).toBe(2);
    await page.goto(root + "/destinations");
    await page.getByRole("button",{name:"Actions for "+name}).filter({visible:true}).click();
    await page.getByRole("menuitem",{name:"Edit destination"}).click();
    const edit = page.getByRole("dialog",{name:"Edit destination"});
    await expect(edit.getByLabel("Username")).toHaveValue("");
    await expect(edit.locator('input[name="password"]')).toHaveValue("");
    await edit.getByLabel("Destination name").fill(name+" updated");
    await edit.getByRole("button",{name:"Save destination"}).click();
    await page.getByRole("button",{name:"Actions for "+name+" updated"}).filter({visible:true}).click();
    await page.getByRole("menuitem",{name:"Delete destination"}).click();
    await page.getByRole("dialog",{name:"Delete destination?"}).getByRole("button",{name:"Delete destination"}).click();
    await expect(page.getByText(name+" updated",{exact:true})).toHaveCount(0);
  } finally {
    await remote.close();
  }
});
