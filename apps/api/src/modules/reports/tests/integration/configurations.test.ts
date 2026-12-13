import { expect, it } from "bun:test";
import { and, eq } from "drizzle-orm";
import { call, signIn } from "../../../../../test/helpers/app";
import { db } from "../../../../kernel/db";
import { activity } from "../../../audit";
import { rolePermissions } from "../../../rbac";
import { spaces, withSpace } from "../../../spaces";
import { makeReport } from "../../make";
import { reportConfigurations, reportFiles } from "../../schema";
import { fileFixture } from "./file-fixture";

it("saves and reruns private settings, encrypts both parameter snapshots, and preserves files after removal", async () => {
  const f = await fileFixture();
  try {
    f.spec.sections.title = "{name} for {param.team}";
    f.spec.output.format = "txt";
    await f.activate();
    const base = f.base + "/configurations", id = crypto.randomUUID(), url = base + "/" + id;
    const settings = { id, templateId: f.template.id, name: "Weekly team report", masking: "masked", parameters: { team: "Hidden team 943" } };
    const post = (body: unknown) => call("POST", base, { token: f.token, body });
    expect((await post({ ...settings, parameters: {} })).status).toBe(400);
    const made = await Promise.all([post({ ...settings, id: id.toUpperCase(), templateId: settings.templateId.toUpperCase() }), post(settings)]);
    expect(made.map(r => r.status)).toEqual([201,201]);
    const dto = await made[0]!.json();
    expect(await made[1]!.json()).toEqual(dto);
    expect(dto).toMatchObject({ id, name: settings.name, templateName: "Roster" });
    expect(JSON.stringify(dto)).not.toContain("Hidden team");
    expect((await post({ ...settings, name: "different" })).status).toBe(409);
    expect(await (await call("GET", base + "?q=weekly", { token: f.token })).json()).toMatchObject({ total: 1, items: [dto] });
    for (const token of [f.admin, await signIn("superadmin")]) {
      expect(await (await call("GET", base, { token })).json()).toMatchObject({ total: 0, items: [] });
      expect((await call("POST", url + "/files", { token, body: { idempotencyKey: "private" } })).status).toBe(404);
      expect((await call("DELETE", url, { token })).status).toBe(404);
    }
    const run = () => call("POST", url + "/files", { token: f.token, body: { idempotencyKey: "rerun" } });
    const [a,b] = await Promise.all([run(),run()]);
    expect(a.status).toBe(202); expect(b.status).toBe(202);
    const file = await a.json() as { id: string; name: string };
    expect(await b.json()).toMatchObject({ id: file.id, name: settings.name });
    const different = crypto.randomUUID();
    expect((await post({ ...settings, id: different })).status).toBe(201);
    expect((await call("POST", base + "/" + different + "/files", { token: f.token, body: { idempotencyKey: "rerun" } })).status).toBe(409);
    const scope = { spaceIds: [f.spaceId], userId: null };
    const [config] = await withSpace(scope, tx => tx.select().from(reportConfigurations).where(eq(reportConfigurations.id, id)));
    const [snapshot] = await withSpace(scope, tx => tx.select().from(reportFiles).where(eq(reportFiles.id, file.id)));
    expect(config!.parametersEnc).toStartWith("v2:"); expect(snapshot!.parametersEnc).toStartWith("v2:");
    expect(snapshot!.parameters).toEqual({});
    expect(JSON.stringify([config,snapshot])).not.toContain(settings.parameters.team);
    expect((await call("DELETE", url, { token: f.token })).status).toBe(200);
    expect((await run()).status).toBe(404);
    await makeReport(db, { spaceId: f.spaceId, fileId: file.id });
    const response = await call("GET", f.base + "/files/" + file.id + "/download", { token: f.token });
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("Roster for Hidden team 943");
    const audit = await db.select().from(activity).where(eq(activity.targetId, id));
    expect(audit.map(a => a.action).sort()).toEqual(["report.configuration_create", "report.configuration_delete"]);
    expect(JSON.stringify(audit)).not.toContain(settings.parameters.team);
  } finally { await f.cleanup(); }
});

it("makes new files from the latest active design and replays already-saved settings after its parameters change", async () => {
  const f = await fileFixture();
  try {
    await f.activate();
    const base = f.base + "/configurations", id = crypto.randomUUID();
    const settings = { id, templateId: f.template.id, name: "Weekly team report", masking: "masked", parameters: { team: "North" } };
    const save = () => call("POST", base, { token: f.token, body: settings });
    const run = (key: string) => call("POST", base + "/" + id + "/files", { token: f.token, body: { idempotencyKey: key } });
    expect((await save()).status).toBe(201);
    const first = await (await run("first")).json() as { id: string; version: number };
    expect(first.version).toBe(1);
    const designUrl = f.base + "/templates/" + f.template.id;
    const release = async (pattern: string) => {
      const draft = await (await call("POST", designUrl + "/draft", { token: f.token })).json() as { id: string; revision: number };
      const v = designUrl + "/versions/" + draft.id;
      const spec = { ...f.spec, sections: { ...f.spec.sections, title: pattern } };
      const updated = await (await call("PATCH", v, { token: f.token, body: { spec, revision: draft.revision } })).json() as { revision: number };
      expect((await call("POST", v + "/activate", { token: f.token, body: { revision: updated.revision } })).status).toBe(200);
    };
    await release("{param.team}");
    expect(await (await run("next")).json()).toMatchObject({ version: 2, name: settings.name });
    await release("{param.another}");
    expect((await run("missing")).status).toBe(400);
    expect(await (await run("first")).json()).toMatchObject({ id: first.id, version: 1 });
    expect((await save()).status).toBe(201);
    expect((await call("PATCH", designUrl, { token: f.token, body: { archived: true } })).status).toBe(200);
    expect((await save()).status).toBe(201);
    expect((await run("new")).status).toBe(409);
  } finally { await f.cleanup(); }
});

it("applies current provider, masking and space access to saved-report metadata, counts and writes", async () => {
  let allowed = true;
  const f = await fileFixture({ authorizeArtifact: async () => allowed });
  try {
    await f.activate();
    const base = f.base + "/configurations", id = crypto.randomUUID(), url = base + "/" + id;
    const body = { id, templateId: f.template.id, name: "Full roster", masking: "full", parameters: {} };
    const post = () => call("POST", base, { token: f.token, body });
    const list = () => call("GET", base, { token: f.token }).then(r => r.json());
    const run = () => call("POST", url + "/files", { token: f.token, body: { idempotencyKey: "full" } });
    expect((await post()).status).toBe(201);
    allowed = false;
    expect(await list()).toMatchObject({ total: 0, items: [] });
    expect((await run()).status).toBe(403); expect((await post()).status).toBe(403);
    allowed = true;
    const outside = crypto.randomUUID();
    await db.insert(spaces).values({ id: outside, code: "outside", name: "Outside" });
    const other = await call("POST", url.replace(f.spaceId,outside) + "/files", { token: await signIn("superadmin"), body: { idempotencyKey: "outside" } });
    expect(other.status).toBe(404);
    await db.delete(rolePermissions).where(and(eq(rolePermissions.roleId, f.roleId), eq(rolePermissions.permission, "report.download_full")));
    expect(await list()).toMatchObject({ total: 0, items: [] });
    expect((await run()).status).toBe(403); expect((await post()).status).toBe(403);
    await db.insert(rolePermissions).values({ roleId: f.roleId, permission: "report.download_full" });
    await db.update(spaces).set({ status: "archived" }).where(eq(spaces.id, f.spaceId));
    expect((await run()).status).toBe(409); expect((await post()).status).toBe(409);
  } finally { await f.cleanup(); }
});
