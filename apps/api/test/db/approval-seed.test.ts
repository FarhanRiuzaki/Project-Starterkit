// The approval demo (seedApprovalDemo, D7): a workflow and a binding made by one demo user and published by another,
// then waiting, approved and rejected requests, all through the approvals services; refused in production, once only,
// and the request it leaves waiting is decided through the API by a second actor while its asker is refused.
import { beforeEach, describe, expect, it } from "bun:test";
import type { ApprovalRowDto } from "@starterkit/shared/contracts/approvals";
import type { Page } from "@starterkit/shared/contracts/common";
import type { ProjectDto } from "@starterkit/shared/contracts/projects";
import { and, asc, count, eq, inArray } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { DEMO_NOTE, DEMO_REQUESTS, seedApprovalDemo } from "../../src/db/seed/approvals";
import { db } from "../../src/kernel/db";
import { approvalBindings, approvalBindingVersions, approvalDecisions, approvalRequests, workflows, workflowVersions } from "../../src/modules/approvals";
import { activity } from "../../src/modules/audit";
import { projects } from "../../src/modules/projects";
import { users } from "../../src/modules/users";
import { call, resetData, signIn } from "../helpers/app";

const n = async (t: PgTable) => (await db.select({ n: count() }).from(t))[0]!.n;
const counts = async () => ({
  workflows: await n(workflows), workflowVersions: await n(workflowVersions), bindings: await n(approvalBindings), bindingVersions: await n(approvalBindingVersions),
  requests: await n(approvalRequests), decisions: await n(approvalDecisions), activity: await n(activity), projects: await n(projects),
});
const idOf = async (username: string) => (await db.select({ id: users.id }).from(users).where(eq(users.username, username)))[0]!.id;
const projectNamed = async (name: string) => (await db.select().from(projects).where(eq(projects.name, name)))[0]!;
const requestsByLabel = async () => new Map((await db.select().from(approvalRequests)).map((r) => [r.label, r]));
const err = async (r: Response) => ((await r.json()) as { error: { code: string } }).error.code;

beforeEach(resetData);

describe("seedApprovalDemo", () => {
  it("is refused in production and writes nothing", async () => {
    const e = await seedApprovalDemo({ NODE_ENV: "production" }).catch((x: Error) => x.message);
    expect(e).toBe("The approval demo is refused when NODE_ENV=production.");
    expect(await n(workflows)).toBe(0);
    expect(await n(approvalRequests)).toBe(0);
  });

  it("makes waiting, approved and rejected requests through the service rules: one actor asks and authors, another publishes and decides", async () => {
    const sa = await idOf("superadmin");
    const admin = await idOf("admin");
    await seedApprovalDemo({});

    const [w] = await db.select().from(workflows);
    const [wv] = await db.select().from(workflowVersions).where(eq(workflowVersions.workflowId, w!.id));
    expect(wv).toMatchObject({ status: "published", makerId: sa, submittedBy: sa, decidedBy: admin });
    const [bv] = await db.select().from(approvalBindingVersions);
    expect(bv).toMatchObject({ module: "projects", kind: "archive", status: "published", makerId: sa, submittedBy: sa, decidedBy: admin });
    expect(await db.select({ updatedBy: approvalBindings.updatedBy }).from(approvalBindings)).toEqual([{ updatedBy: admin }]);

    const rqs = await requestsByLabel();
    expect(DEMO_REQUESTS.map((d) => [d.project, rqs.get(d.project)?.status])).toEqual([["Borobudur", "pending"], ["Cendana", "approved"], ["Elang", "rejected"]]);
    for (const rq of rqs.values()) {
      expect(rq.requestedBy).toBe(sa);
      expect(rq.workflowId).toBe(w!.id);
      expect(rq.note).toBe(DEMO_NOTE);
    }
    const decisions = await db.select().from(approvalDecisions);
    expect(decisions.map((d) => [rqs.get("Cendana")!.id === d.requestId ? "Cendana" : "Elang", d.decision, d.userId, d.override]).sort())
      .toEqual([["Cendana", "approve", admin, false], ["Elang", "reject", admin, false]]);
    expect(decisions.every((d) => d.userId !== sa)).toBe(true);
    expect((await projectNamed("Borobudur")).status).toBe("active");
    expect((await projectNamed("Cendana")).status).toBe("archived");
    expect((await projectNamed("Elang")).status).toBe("active");

    // the activity log has what the routes write: each step by the actor who took it
    const ids = [w!.id, "projects.archive", ...[...rqs.values()].map((r) => r.id), (await projectNamed("Cendana")).id];
    const log = await db.select({ action: activity.action, actor: activity.actorName }).from(activity).where(inArray(activity.targetId, ids)).orderBy(asc(activity.id));
    expect(log).toEqual([
      { action: "workflow.create", actor: "Super Admin" }, { action: "workflow.submit", actor: "Super Admin" }, { action: "workflow.publish", actor: "Admin User" },
      { action: "binding.save", actor: "Super Admin" }, { action: "binding.submit", actor: "Super Admin" }, { action: "binding.publish", actor: "Admin User" },
      { action: "approval.request", actor: "Super Admin" },
      { action: "approval.request", actor: "Super Admin" }, { action: "project.update", actor: "Admin User" }, { action: "approval.approve", actor: "Admin User" },
      { action: "approval.request", actor: "Super Admin" }, { action: "approval.reject", actor: "Admin User" },
    ]);
  });

  it("twice creates no duplicates; the waiting request is decided through the API by a second actor, never its asker", async () => {
    await seedApprovalDemo({});
    const first = await counts();
    await seedApprovalDemo({});
    expect(await counts()).toEqual(first);
    expect(first).toMatchObject({ workflows: 1, workflowVersions: 1, bindings: 1, bindingVersions: 1, requests: 3, decisions: 2 });

    const waiting = (await requestsByLabel()).get("Borobudur")!;
    const asker = await signIn("superadmin");
    for (const how of ["approve", "override"] as const) {
      const r = await call("POST", `/v1/approval-requests/${waiting.id}/${how}`, { token: asker, body: how === "override" ? { reason: "Mine" } : {} });
      expect(r.status).toBe(409);
      expect(await err(r)).toBe("self_approval");
    }

    const approver = await signIn("admin");
    const inbox = (await (await call("GET", "/v1/approvals?mine=1", { token: approver })).json()) as Page<ApprovalRowDto>;
    expect(inbox.items.map((x) => [x.subject.label, x.blocked])).toEqual([["Borobudur", null]]);
    const ok = await call("POST", `/v1/approval-requests/${waiting.id}/approve`, { token: approver, body: { note: "Checked" } });
    expect(await ok.json()).toEqual({ status: "approved" });
    expect((await projectNamed("Borobudur")).status).toBe("archived");

    // the API's decision is recorded as the seed's was
    const approvals = await db.select().from(activity).where(eq(activity.action, "approval.approve")).orderBy(asc(activity.id));
    expect(approvals).toHaveLength(2);
    const [seeded, real] = approvals as [typeof activity.$inferSelect, typeof activity.$inferSelect];
    expect([seeded.actorName, seeded.targetType, Object.keys(seeded.after as object).sort()]).toEqual([real.actorName, real.targetType, Object.keys(real.after as object).sort()]);

    // a third run finds every demo request decided and adds none
    await seedApprovalDemo({});
    expect(await n(approvalRequests)).toBe(3);
  });

  it("leaves other changes as they were: a project made today archives at once", async () => {
    await seedApprovalDemo({});
    const token = await signIn("superadmin");
    const p = (await (await call("POST", "/v1/projects", { token, body: { name: "Fresh" } })).json()) as ProjectDto;
    const r = (await (await call("PATCH", `/v1/projects/${p.id}`, { token, body: { status: "archived" } })).json()) as ProjectDto;
    expect(r).toMatchObject({ status: "archived", pendingApproval: null });
    expect(await db.select().from(approvalRequests).where(and(eq(approvalRequests.subjectId, p.id)))).toEqual([]);
  });
});

const json = async <T>(r: Response | Promise<Response>) => (await (await r).json()) as T;
const anyAdmin = [{ name: "", groups: [{ roles: ["Admin"], users: [], need: { kind: "any" } }] }];

describe("seedApprovalDemo leaves approval work it did not make as it is", () => {
  for (const state of ["draft", "in_review"] as const) {
    it(`another actor's projects.archive binding change in ${state} stays ${state}, unpublished; no demo request is made`, async () => {
      const op = await signIn("twofa");
      const w = await json<{ id: string }>(call("POST", "/v1/workflows", { token: op, body: { spec: { name: "Operator review", levels: anyAdmin } } }));
      expect((await call("POST", `/v1/workflows/${w.id}/draft/submit`, { token: op })).status).toBe(200);
      expect((await call("POST", `/v1/workflows/${w.id}/review/approve`, { token: await signIn("admin"), body: {} })).status).toBe(200);
      const spec = { rules: [{ name: "Operator rule awaiting review", when: { all: [{ field: "project.age_days", op: "gte", value: "1" }] }, workflowId: w.id }], otherwise: null };
      expect((await call("PUT", "/v1/approval-triggers/projects/archive", { token: op, body: { spec } })).status).toBe(200);
      if (state === "in_review") expect((await call("POST", "/v1/approval-triggers/projects/archive/draft/submit", { token: op })).status).toBe(200);
      const before = await db.select().from(approvalBindingVersions);
      expect(before.map((v) => v.status)).toEqual([state]);

      await seedApprovalDemo({});
      expect(await db.select().from(approvalBindingVersions)).toEqual(before);
      expect(await n(approvalBindings)).toBe(0);
      expect(await n(approvalRequests)).toBe(0);
    });
  }

  it("a workflow named like the demo's that another actor made stays as it is; nothing is bound or asked", async () => {
    const op = await signIn("twofa");
    const w = await json<{ id: string }>(call("POST", "/v1/workflows", { token: op, body: { spec: { name: "Project archive review", levels: anyAdmin } } }));
    expect((await call("POST", `/v1/workflows/${w.id}/draft/submit`, { token: op })).status).toBe(200);
    const before = await db.select().from(workflowVersions);

    await seedApprovalDemo({});
    expect(await db.select().from(workflowVersions)).toEqual(before);
    expect(await n(approvalBindingVersions)).toBe(0);
    expect(await n(approvalRequests)).toBe(0);
  });

  for (const who of ["twofa", "superadmin"]) {
    it(`a pending request ${who} asked for on a demo project stays pending and undecided; its project stays active`, async () => {
      // a first run that reached the binding but not Cendana: Cendana is out of its way, then back
      const cendana = await projectNamed("Cendana");
      await db.update(projects).set({ name: "Cendana (held)" }).where(eq(projects.id, cendana.id));
      await seedApprovalDemo({});
      await db.update(projects).set({ name: "Cendana" }).where(eq(projects.id, cendana.id));
      const held = (await json<ProjectDto>(call("PATCH", `/v1/projects/${cendana.id}`, { token: await signIn(who), body: { status: "archived" } }))).pendingApproval;
      expect(held).toBeString();

      await seedApprovalDemo({});
      const rows = await db.select().from(approvalRequests).where(eq(approvalRequests.subjectId, cendana.id));
      expect(rows.map((r) => [r.id, r.status, r.requestedBy, r.decidedBy])).toEqual([[held!, "pending", await idOf(who), null]]);
      expect(await db.select().from(approvalDecisions).where(eq(approvalDecisions.requestId, held!))).toEqual([]);
      expect((await projectNamed("Cendana")).status).toBe("active");
    });
  }

  it("resumes its own request after an interruption: a seeded request left pending is decided as planned", async () => {
    await seedApprovalDemo({});
    const rq = (await requestsByLabel()).get("Cendana")!;
    // what a run stopped between asking and deciding leaves behind
    await db.delete(approvalDecisions).where(eq(approvalDecisions.requestId, rq.id));
    await db.update(approvalRequests).set({ status: "pending", decidedBy: null, decidedAt: null, decisionNote: null }).where(eq(approvalRequests.id, rq.id));
    await db.update(projects).set({ status: "active" }).where(eq(projects.name, "Cendana"));

    await seedApprovalDemo({});
    expect((await requestsByLabel()).get("Cendana")).toMatchObject({ id: rq.id, status: "approved", decidedBy: await idOf("admin") });
    expect((await projectNamed("Cendana")).status).toBe("archived");
    expect(await n(approvalRequests)).toBe(3);
  });
});
