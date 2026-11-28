// The workflow library and the triggers' bindings (DEC-052): workflow.manage edits, another holder publishes (a
// Superadmin their own only by override, with a reason); only a draft's maker saves it; names are unique; a binding
// tests only its trigger's fields and picks only live workflows; archiving a workflow a binding picks is refused.
import { beforeEach, describe, expect, it } from "bun:test";
import type { Page } from "@starterkit/shared/contracts/common";
import type { TriggerDto, TriggerListDto, WorkflowDetailDto, WorkflowRowDto } from "@starterkit/shared/contracts/workflows";
import type { Level } from "@starterkit/shared/workflows";
import { eq } from "drizzle-orm";
import { call, resetData, signIn } from "../../../../../test/helpers/app";
import { db } from "../../../../kernel/db";
import { activity } from "../../../audit";
import { approvalBindings, workflows } from "../../schema";

const json = async <T>(r: Response | Promise<Response>) => (await (await r).json()) as T;
const err = async (r: Response) => ((await r.json()) as { error: { code: string; message: string } }).error;
const approvers: Level[] = [{ name: "Checker", groups: [{ roles: ["Admin"], users: [], need: { kind: "any" } }] }];
let t: Record<"m1" | "m2" | "sa" | "viewer", string>;

const create = (token: string, name: string, levels: Level[] = approvers) => call("POST", "/v1/workflows", { token, body: { spec: { name, levels } } });
async function made(name: string, token = t.m1) { return json<WorkflowDetailDto>(create(token, name)); }
async function publish(id: string, by = t.m2, maker = t.m1) {
  await call("POST", `/v1/workflows/${id}/draft/submit`, { token: maker });
  return call("POST", `/v1/workflows/${id}/review/approve`, { token: by, body: {} });
}
const bind = (spec: unknown, token = t.m1) => call("PUT", "/v1/approval-triggers/projects/archive", { token, body: { spec } });

beforeEach(async () => {
  await resetData();
  await db.delete(workflows);
  await db.delete(approvalBindings);
  t = { m1: await signIn("admin"), m2: await signIn("twofa"), sa: await signIn("superadmin"), viewer: await signIn("viewer") };
});

describe("the library", () => {
  it("workflow.view reads, workflow.manage edits; a body is read after the guard", async () => {
    expect((await call("GET", "/v1/workflows")).status).toBe(401);
    expect((await call("GET", "/v1/workflows", { token: t.viewer })).status).toBe(403);
    expect((await create(t.viewer, "X")).status).toBe(403);
    expect((await call("POST", "/v1/workflows", { token: t.m1, body: { spec: { name: "X", levels: [] } } })).status).toBe(400);
    expect((await call("GET", `/v1/workflows/${Bun.randomUUIDv7()}`, { token: t.m1 })).status).toBe(404);
    expect((await call("GET", "/v1/workflows/not-a-uuid", { token: t.m1 })).status).toBe(404);
  });

  it("creates a draft, another manager publishes it; the maker can't, a Superadmin only by override with a reason", async () => {
    const r = await create(t.m1, "Two eyes");
    expect(r.status).toBe(201);
    const w = (await r.json()) as WorkflowDetailDto;
    expect(w).toMatchObject({ name: "Two eyes", published: null, open: { version: 1, status: "draft" }, canEdit: true });
    expect((await err(await create(t.m2, "two EYES"))).message).toContain("Pick another name");
    await call("POST", `/v1/workflows/${w.id}/draft/submit`, { token: t.m1 });
    const own = await call("POST", `/v1/workflows/${w.id}/review/approve`, { token: t.m1, body: {} });
    expect(own.status).toBe(409);
    expect((await err(own)).code).toBe("self_approval");
    const ok = await json<WorkflowDetailDto>(call("POST", `/v1/workflows/${w.id}/review/approve`, { token: t.m2, body: { comment: "Fine" } }));
    expect(ok).toMatchObject({ published: { version: 1, status: "published", reviewComment: "Fine" }, open: null });

    const s = await json<WorkflowDetailDto>(create(t.sa, "Mine"));
    await call("POST", `/v1/workflows/${s.id}/draft/submit`, { token: t.sa });
    expect((await err(await call("POST", `/v1/workflows/${s.id}/review/approve`, { token: t.sa, body: {} }))).code).toBe("self_approval");
    const over = await json<WorkflowDetailDto>(call("POST", `/v1/workflows/${s.id}/review/approve`, { token: t.sa, body: { override: true, comment: "Out of hours" } }));
    expect(over.published).toMatchObject({ overrideReason: "Out of hours" });
    const acts = (await db.select({ action: activity.action }).from(activity).where(eq(activity.targetId, w.id)).orderBy(activity.at, activity.id)).map((a) => a.action);
    expect(acts).toEqual(["workflow.create", "workflow.submit", "workflow.publish"]);
  });

  it("only the draft's maker saves it; an unchanged save writes no entry; a reject needs a reason and sends it back", async () => {
    const w = await made("Chain");
    const spec = { name: "Chain", levels: [...approvers, { name: "Second", groups: [{ roles: ["Superadmin"], users: [], need: { kind: "any" } }] }] };
    expect((await err(await call("PATCH", `/v1/workflows/${w.id}/draft`, { token: t.m2, body: { spec } }))).message).toContain("This draft is Admin User's");
    const saved = await json<WorkflowDetailDto>(call("PATCH", `/v1/workflows/${w.id}/draft`, { token: t.m1, body: { spec } }));
    expect(saved.open?.spec.levels).toHaveLength(2);
    const n = (await db.select().from(activity).where(eq(activity.targetId, w.id))).length;
    await call("PATCH", `/v1/workflows/${w.id}/draft`, { token: t.m1, body: { spec } });
    expect((await db.select().from(activity).where(eq(activity.targetId, w.id))).length).toBe(n);
    await call("POST", `/v1/workflows/${w.id}/draft/submit`, { token: t.m1 });
    expect((await call("POST", `/v1/workflows/${w.id}/review/reject`, { token: t.m2, body: {} })).status).toBe(400);
    const back = await json<WorkflowDetailDto>(call("POST", `/v1/workflows/${w.id}/review/reject`, { token: t.m2, body: { comment: "One level" } }));
    expect(back.open).toMatchObject({ status: "draft", reviewComment: "One level" });
  });

  it("only the draft's maker discards it: someone else's draft stays", async () => {
    const w = await made("Mine to discard");
    const r = await call("POST", `/v1/workflows/${w.id}/draft/discard`, { token: t.m2 });
    expect(r.status).toBe(409);
    expect((await err(r)).message).toContain("This draft is Admin User's");
    expect((await json<WorkflowDetailDto>(call("GET", `/v1/workflows/${w.id}`, { token: t.m1 }))).open).toMatchObject({ status: "draft" });
  });

  it("a draft may be unnamed or name nobody while written, but is sent for approval only complete", async () => {
    const w = await json<WorkflowDetailDto>(call("POST", "/v1/workflows", { token: t.m1, body: { spec: { name: "", levels: [{ name: "", groups: [{ roles: [], users: [], need: { kind: "any" } }] }] } } }));
    expect(w.name).toStartWith("Untitled workflow");
    expect((await err(await call("POST", `/v1/workflows/${w.id}/draft/submit`, { token: t.m1 }))).message).toBe("Name the workflow to send it for approval.");
    await call("PATCH", `/v1/workflows/${w.id}/draft`, { token: t.m1, body: { spec: { name: "Named", levels: [{ name: "", groups: [{ roles: [], users: [], need: { kind: "any" } }] }] } } });
    expect((await err(await call("POST", `/v1/workflows/${w.id}/draft/submit`, { token: t.m1 }))).message).toBe("Pick who approves level 1, group 1 to send it for approval.");
  });

  it("lists by name with the live version and how many bindings pick it", async () => {
    const a = await made("Alpha"); await made("Beta");
    await publish(a.id);
    await bind({ rules: [], otherwise: a.id });
    const p = await json<Page<WorkflowRowDto>>(call("GET", "/v1/workflows?q=a", { token: t.m1 }));
    expect(p.items.map((w) => [w.name, w.published?.version ?? null, w.bindings])).toEqual([["Alpha", 1, 1], ["Beta", null, 0]]);
    expect((await call("GET", "/v1/workflows?sort=levels", { token: t.m1 })).status).toBe(400);
  });
});

describe("bindings", () => {
  it("the projects module's archive trigger is registered, unbound until a manager binds it", async () => {
    const l = await json<TriggerListDto>(call("GET", "/v1/approval-triggers", { token: t.m1 }));
    const archive = l.items.find((x) => x.module === "projects" && x.kind === "archive")!;
    expect(archive).toMatchObject({ label: "Archive a project", binding: null });
    expect(archive.fields.map((f) => f.key)).toContain("project.name");
    expect((await call("GET", "/v1/approval-triggers", { token: t.viewer })).status).toBe(403);
  });

  it("picks only live, unarchived workflows, tests only the trigger's fields; an unknown trigger is 404 after the body", async () => {
    const draft = await made("Draft only");
    expect((await err(await bind({ rules: [], otherwise: draft.id }))).message).toContain("has no published version");
    const live = await made("Live"); await publish(live.id);
    const bad = await bind({ rules: [{ name: "Big", when: { all: [{ field: "project.colour", op: "eq", value: "red" }] }, workflowId: live.id }], otherwise: null });
    expect((await err(bad)).message).toBe("The rule “Big” tests a field this change doesn't offer. Pick one of its fields.");
    expect((await call("PUT", "/v1/approval-triggers/projects/nope", { token: t.m1, body: {} })).status).toBe(400);
    expect((await call("PUT", "/v1/approval-triggers/projects/nope", { token: t.m1, body: { spec: { rules: [], otherwise: live.id } } })).status).toBe(404);
    expect((await bind({ rules: [], otherwise: live.id }, t.viewer)).status).toBe(403);
    const ok = await json<TriggerDto>(bind({ rules: [{ name: "Q4", when: { all: [{ field: "project.name", op: "starts_with", value: "Q4" }] }, workflowId: live.id }], otherwise: null }));
    expect(ok.binding).toMatchObject({ workflows: [{ id: live.id, name: "Live", live: true, archived: false }], updatedBy: { name: "Admin User" } });
    const acts = (await db.select({ action: activity.action }).from(activity).where(eq(activity.targetId, "projects.archive"))).map((a) => a.action);
    expect(acts).toEqual(["binding.save"]);
  });

  it("archiving a workflow a binding picks is refused until the binding is removed; used-by names the trigger and rule", async () => {
    const w = await made("Used"); await publish(w.id);
    await bind({ rules: [], otherwise: w.id });
    expect((await json<WorkflowDetailDto>(call("GET", `/v1/workflows/${w.id}`, { token: t.m1 }))).usedBy).toEqual([{ module: "projects", kind: "archive", label: "Archive a project", rules: ["Otherwise"] }]);
    const no = await call("POST", `/v1/workflows/${w.id}/archive`, { token: t.m1 });
    expect((await err(no)).message).toBe("Bindings still pick this workflow: Archive a project. Change them first.");
    expect((await json<TriggerDto>(call("DELETE", "/v1/approval-triggers/projects/archive", { token: t.m1 }))).binding).toBeNull();
    expect((await json<WorkflowDetailDto>(call("POST", `/v1/workflows/${w.id}/archive`, { token: t.m1 }))).archived).toBe(true);
    expect((await err(await bind({ rules: [], otherwise: w.id }))).message).toContain("is archived");
  });
});
