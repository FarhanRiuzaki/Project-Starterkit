// Approval requests (DEC-052) through the reference consumer, the projects module's "Archive a project" trigger: an
// unbound trigger changes at once; a bound one holds the change in a request whose chain is the workflow's live
// version; the asker never approves (maker-checker), one person decides one level, a reject or cancel drops it, a
// Superadmin overrides with a reason but never their own; nobody who can't open projects approves or sees it.
import { beforeEach, describe, expect, it } from "bun:test";
import type { ApprovalRowDto, RequestViewDto } from "@starterkit/shared/contracts/approvals";
import type { Page } from "@starterkit/shared/contracts/common";
import type { ProjectDto } from "@starterkit/shared/contracts/projects";
import type { WorkflowDetailDto } from "@starterkit/shared/contracts/workflows";
import type { Level } from "@starterkit/shared/workflows";
import { and, eq } from "drizzle-orm";
import { call, resetData, signIn } from "../../../../../test/helpers/app";
import { db } from "../../../../kernel/db";
import { activity } from "../../../audit";
import { projects } from "../../../projects";
import { userRoles } from "../../../rbac";
import { users } from "../../../users";
import { approvalBindings, approvalBindingVersions, approvalRequests, workflows, workflowVersions } from "../../schema";
import { xactLock } from "../../../../kernel/locks";
import { countQueries, holdTx, lockWaiters } from "../../../../../test/helpers/db";
import { budget } from "../../../../../test/helpers/perf";

const json = async <T>(r: Response | Promise<Response>) => (await (await r).json()) as T;
const err = async (r: Response) => ((await r.json()) as { error: { code: string; message: string } }).error;
const idOf = async (u: string) => (await db.select({ id: users.id }).from(users).where(eq(users.username, u)))[0]!.id;
let t: Record<"asker" | "a1" | "a2" | "sa" | "viewer", string>;
let ids: Record<"a1" | "a2" | "viewer", string>;

/** A published workflow (made by superadmin, published by admin) bound to projects.archive as `otherwise`, or under `rule`. */
async function bound(levels: Level[], rule?: unknown) {
  const w = await json<WorkflowDetailDto>(call("POST", "/v1/workflows", { token: t.sa, body: { spec: { name: "Archive check", levels } } }));
  await call("POST", `/v1/workflows/${w.id}/draft/submit`, { token: t.sa });
  await call("POST", `/v1/workflows/${w.id}/review/approve`, { token: t.a1, body: {} });
  const spec = rule ? { rules: [{ name: "Quarterly", when: rule, workflowId: w.id }], otherwise: null } : { rules: [], otherwise: w.id };
  expect((await call("PUT", "/v1/approval-triggers/projects/archive", { token: t.sa, body: { spec } })).status).toBe(200);
  await call("POST", "/v1/approval-triggers/projects/archive/draft/submit", { token: t.sa });
  expect((await call("POST", "/v1/approval-triggers/projects/archive/review/approve", { token: t.a1, body: {} })).status).toBe(200);
  return w.id;
}
const one = (users: string[], need: Level["groups"][number]["need"] = { kind: "any" }, name = ""): Level => ({ name, groups: [{ roles: [], users, need }] });
async function project(name: string) {
  return json<ProjectDto>(call("POST", "/v1/projects", { token: t.asker, body: { name } }));
}
const archive = (id: string, token = t.asker) => call("PATCH", `/v1/projects/${id}`, { token, body: { status: "archived" } });
const view = (id: string, token: string) => call("GET", `/v1/approval-requests/${id}`, { token });
const decide = (id: string, how: "approve" | "reject" | "override" | "cancel", token: string, body: unknown = {}) => call("POST", `/v1/approval-requests/${id}/${how}`, { token, body });
const statusOf = async (id: string) => (await db.select({ s: projects.status }).from(projects).where(eq(projects.id, id)))[0]!.s;

beforeEach(async () => {
  await resetData();
  await db.delete(workflows);
  await db.delete(approvalBindings);
  await db.delete(projects);
  // the asker and the approvers hold project.* through Admin; Viewer can't open projects
  const asker = Bun.randomUUIDv7();
  const [admin] = await db.select().from(users).where(eq(users.username, "admin"));
  await db.insert(users).values({ id: asker, name: "Asker", username: "asker", email: "asker@example.com", passwordHash: admin!.passwordHash });
  for (const r of await db.select().from(userRoles).where(eq(userRoles.userId, admin!.id))) await db.insert(userRoles).values({ userId: asker, roleId: r.roleId });
  t = { asker: await signIn("asker"), a1: await signIn("admin"), a2: await signIn("twofa"), sa: await signIn("superadmin"), viewer: await signIn("viewer") };
  ids = { a1: await idOf("admin"), a2: await idOf("twofa"), viewer: await idOf("viewer") };
});

describe("an unbound trigger", () => {
  it("archives at once, as before", async () => {
    const p = await project("Apollo");
    const r = await json<ProjectDto>(archive(p.id));
    expect(r).toMatchObject({ status: "archived", pendingApproval: null });
  });
});

describe("a bound trigger", () => {
  it("holds the change in a request; the asker can't approve it; an approver does and the project is archived", async () => {
    await bound([one([ids.a1, ids.a2])]);
    const p = await project("Apollo");
    const held = await json<ProjectDto>(archive(p.id));
    expect(held.status).toBe("active");
    expect(held.pendingApproval).toBeString();
    const rq = held.pendingApproval!;
    expect((await json<ProjectDto>(call("GET", `/v1/projects/${p.id}`, { token: t.asker }))).pendingApproval).toBe(rq);
    expect((await err(await archive(p.id))).message).toBe("A change of this item already waits for a decision.");

    const v = await json<RequestViewDto>(view(rq, t.asker));
    expect(v).toMatchObject({ trigger: "Archive a project", subject: { id: p.id, label: "Apollo", href: `/projects/${p.id}` }, workflowName: "Archive check", ruleName: "Otherwise", canCancel: true });
    expect(v.blocked).toBe("You asked for this. Someone else in the chain decides it.");
    expect(v.context).toContainEqual({ label: "Name", value: "Apollo" });
    const self = await decide(rq, "approve", t.asker);
    expect(self.status).toBe(409);
    expect((await err(self)).code).toBe("self_approval");

    expect(await json(decide(rq, "approve", t.a2, { note: "ok" }))).toEqual({ status: "approved" });
    expect(await statusOf(p.id)).toBe("archived");
    const acts = await db.select({ action: activity.action, actor: activity.actorName }).from(activity).where(and(eq(activity.targetId, p.id), eq(activity.action, "project.update")));
    expect(acts).toEqual([{ action: "project.update", actor: "Two Factor" }]);
    expect((await err(await decide(rq, "approve", t.a1))).code).toBe("invalid_state");
  });

  it("levels pass in order, one person decides one level", async () => {
    await bound([one([ids.a1, ids.a2], { kind: "any" }, "First"), one([ids.a1, ids.a2], { kind: "any" }, "Second")]);
    const p = await project("Borobudur");
    const rq = (await json<ProjectDto>(archive(p.id))).pendingApproval!;
    expect(await json(decide(rq, "approve", t.a1))).toEqual({ status: "pending" });
    expect((await err(await decide(rq, "approve", t.a1))).message).toBe("You decided this request already. Each person decides one level.");
    expect(await statusOf(p.id)).toBe("active");
    expect(await json(decide(rq, "approve", t.a2))).toEqual({ status: "approved" });
    expect(await statusOf(p.id)).toBe("archived");
    const v = await json<RequestViewDto>(view(rq, t.a1));
    expect(v.levels.map((l) => l.state)).toEqual(["done", "done"]);
  });

  it("a reject needs a reason and ends it; the asker cancels; the project stays active", async () => {
    await bound([one([ids.a1])]);
    const p = await project("Cendana");
    const rq = (await json<ProjectDto>(archive(p.id))).pendingApproval!;
    expect((await decide(rq, "reject", t.a1, {})).status).toBe(400);
    expect((await decide(rq, "reject", t.a2, { note: "No" })).status).toBe(403);
    expect(await json(decide(rq, "reject", t.a1, { note: "Still in use" }))).toEqual({ status: "rejected" });
    expect(await statusOf(p.id)).toBe("active");
    const rq2 = (await json<ProjectDto>(archive(p.id))).pendingApproval!;
    expect((await decide(rq2, "cancel", t.a1)).status).toBe(403);
    expect(await json(decide(rq2, "cancel", t.asker))).toEqual({ status: "cancelled" });
    expect((await json<ProjectDto>(call("GET", `/v1/projects/${p.id}`, { token: t.asker }))).pendingApproval).toBeNull();
  });

  it("deleting the project cancels its waiting archive request, with an activity entry", async () => {
    await bound([one([ids.a1])]);
    const p = await project("Krakatau");
    const rq = (await json<ProjectDto>(archive(p.id))).pendingApproval!;
    expect((await call("DELETE", `/v1/projects/${p.id}`, { token: t.a1 })).status).toBe(200);
    expect((await json<RequestViewDto>(view(rq, t.a1))).status).toBe("cancelled");
    const acts = await db.select({ action: activity.action, after: activity.after }).from(activity).where(eq(activity.targetId, rq)).orderBy(activity.at, activity.id);
    expect(acts.map((a) => a.action)).toEqual(["approval.request", "approval.cancel"]);
    expect(acts[1]!.after).toMatchObject({ reason: "Its project was deleted." });
    expect((await decide(rq, "approve", t.a1)).status).toBe(409);
  });

  it("a new project is always active: creating one archived would skip the approval", async () => {
    await bound([one([ids.a1])]);
    const r = await call("POST", "/v1/projects", { token: t.asker, body: { name: "Lombok", status: "archived" } });
    expect(r.status).toBe(400);
    expect(await db.$count(projects)).toBe(0);
  });

  it("a Superadmin overrides with a reason, never their own request", async () => {
    await bound([one([ids.a1]), one([ids.a2])]);
    const p = await project("Dieng");
    const rq = (await json<ProjectDto>(archive(p.id))).pendingApproval!;
    expect((await decide(rq, "override", t.a1, { reason: "x" })).status).toBe(403);
    expect((await decide(rq, "override", t.sa, {})).status).toBe(400);
    expect(await json(decide(rq, "override", t.sa, { reason: "Year end" }))).toEqual({ status: "approved" });
    expect(await statusOf(p.id)).toBe("archived");
    expect((await json<RequestViewDto>(view(rq, t.sa))).override).toMatchObject({ reason: "Year end" });

    const own = await json<ProjectDto>(call("POST", "/v1/projects", { token: t.sa, body: { name: "Elang" } }));
    const mine = (await json<ProjectDto>(archive(own.id, t.sa))).pendingApproval!;
    expect((await err(await decide(mine, "override", t.sa, { reason: "Mine" }))).code).toBe("self_approval");
  });

  it("a rule picks the workflow by the project's fields; no rule and no otherwise = no approval", async () => {
    await bound([one([ids.a1])], { all: [{ field: "project.name", op: "starts_with", value: "Q4" }] });
    const q = await project("Q4 plan");
    expect((await json<ProjectDto>(archive(q.id))).pendingApproval).toBeString();
    const other = await project("Flores");
    expect(await json<ProjectDto>(archive(other.id))).toMatchObject({ status: "archived", pendingApproval: null });
  });

  it("nobody who can't open projects approves: a level of only such people refuses the request", async () => {
    await bound([one([ids.viewer])]);
    const p = await project("Garuda");
    const r = await archive(p.id);
    expect(r.status).toBe(409);
    expect((await err(r)).message).toBe("Level 1 of the “Archive check” workflow has nobody else who can approve it. Ask a workflow manager to fix it.");
    expect(await statusOf(p.id)).toBe("active");
  });
});

describe("the inbox", () => {
  it("lists what the caller may see; waiting for me = what they may decide now; a request they can't see is 404", async () => {
    await bound([one([ids.a2])]);
    const p = await project("Halmahera");
    const rq = (await json<ProjectDto>(archive(p.id))).pendingApproval!;
    const mine = (token: string) => json<Page<ApprovalRowDto>>(call("GET", "/v1/approvals?mine=1&status=pending", { token }));
    expect((await mine(t.a2)).items.map((x) => [x.id, x.blocked])).toEqual([[rq, null]]);
    expect((await mine(t.a1)).items).toEqual([]);
    expect((await mine(t.asker)).items).toEqual([]);
    const all = await json<Page<ApprovalRowDto>>(call("GET", "/v1/approvals", { token: t.a1 }));
    expect(all.items[0]).toMatchObject({ id: rq, trigger: "Archive a project", subject: { label: "Halmahera" }, level: { at: 1, of: 1 }, requester: { name: "Asker" } });
    expect((await json<Page<ApprovalRowDto>>(call("GET", "/v1/approvals", { token: t.viewer }))).items).toEqual([]);
    expect((await view(rq, t.viewer)).status).toBe(404);
    expect((await decide(rq, "approve", t.viewer)).status).toBe(404);
    expect((await call("GET", "/v1/approvals?status=lost")).status).toBe(400);
    expect((await call("GET", "/v1/approvals")).status).toBe(401);
    const f = await json<{ status: Record<string, number>; trigger: Record<string, number> }>(call("GET", "/v1/approvals/facets", { token: t.a1 }));
    expect(f).toEqual({ status: { pending: 1 }, trigger: { "projects.archive": 1 } });
  });
});

describe("waiting for me at scale", () => {
  it("300 waiting requests: the inbox and its facets take a bounded number of queries, well under the statement timeout", async () => {
    const asker = (await db.select({ id: users.id }).from(users).where(eq(users.username, "asker")))[0]!.id;
    const group = (g: Partial<Level["groups"][number]>): Level[] => [{ name: "", groups: [{ roles: [], users: [], need: { kind: "any" }, ...g }] }];
    const chains = [group({ users: [ids.a2] }), group({ roles: ["Admin"] }), group({ users: [ids.a1] })];
    await db.insert(approvalRequests).values(Array.from({ length: 300 }, (_, i) => ({
      id: Bun.randomUUIDv7(), module: "projects", kind: "archive", subjectId: Bun.randomUUIDv7(), label: `Project ${i}`, href: null, context: {},
      requestedBy: asker, workflowName: "Archive check", ruleName: "Otherwise", chain: chains[i % 3]!,
    })));
    const start = performance.now();
    const page = await countQueries(() => json<Page<ApprovalRowDto>>(call("GET", "/v1/approvals?mine=1&status=pending&pageSize=100", { token: t.a2 })));
    const facets = await countQueries(() => json<{ status: Record<string, number> }>(call("GET", "/v1/approvals/facets?mine=1", { token: t.a2 })));
    const ms = performance.now() - start;
    expect(page.result.total).toBe(200);
    expect(page.result.items.every((x) => x.blocked === null)).toBe(true);
    expect(facets.result.status).toEqual({ pending: 200 });
    expect(page.queries).toBeLessThan(25);
    expect(facets.queries).toBeLessThan(15);
    expect(ms).toBeLessThan(budget(2000));
  });

  it("past the 500-request window the answer is incomplete (totalCapped), never an empty complete one; narrowing finds a request beyond it; who sees nothing gets no hint", async () => {
    const asker = (await db.select({ id: users.id }).from(users).where(eq(users.username, "asker")))[0]!.id;
    const chain = (who: string): Level[] => [{ name: "", groups: [{ roles: [], users: [who], need: { kind: "any" } }] }];
    const at = (i: number) => new Date(Date.UTC(2026, 0, 1) + i * 1000);
    const row = (i: number, label: string, who: string) => ({
      id: Bun.randomUUIDv7(), module: "projects", kind: "archive", subjectId: Bun.randomUUIDv7(), label, href: null, context: {},
      requestedBy: asker, workflowName: "Archive check", ruleName: "Otherwise", chain: chain(who), requestedAt: at(i),
    });
    // 501 older requests a2 can see but not decide (a1 decides them), then one a2 decides, newer than all of them
    const beyond = row(600, "Beyond the window", ids.a2);
    await db.insert(approvalRequests).values([...Array.from({ length: 501 }, (_, i) => row(i, `Project ${i}`, ids.a1)), beyond]);
    const page = (q: string, token: string) => json<Page<ApprovalRowDto>>(call("GET", `/v1/approvals?${q}`, { token }));

    const capped = await page("mine=1", t.a2);
    expect(capped).toMatchObject({ items: [], total: 0, totalCapped: true });
    const narrowed = await page(`mine=1&q=${encodeURIComponent("Beyond")}`, t.a2);
    expect(narrowed.items.map((x) => x.id)).toEqual([beyond.id]);
    expect(narrowed.total).toBe(1);
    expect(narrowed.totalCapped).toBeUndefined();
    // a1 decides the first 500 of them: the result has rows, yet stays incomplete
    const some = await page("mine=1", t.a1);
    expect(some.total).toBe(500);
    expect(some.totalCapped).toBe(true);
    // the viewer can't open projects: nothing, complete, and no sign that 502 requests wait
    for (const q of ["mine=1", "", "status=pending"]) expect(await page(q, t.viewer)).toEqual({ items: [], total: 0, page: 1, pageSize: 15 });
    expect(await json(call("GET", "/v1/approvals/facets?mine=1", { token: t.viewer }))).toEqual({ status: {}, trigger: {} });
  });
});

it("queues archive, workflow publication and binding publication before their business rows", async () => {
  const wid = await bound([one([ids.a1])]);
  const p = await project("Quarterly");
  const route = "/v1/approval-triggers/projects/archive";
  expect((await call("POST", `/v1/workflows/${wid}/draft`, { token: t.sa })).status).toBe(200);
  expect((await call("POST", `/v1/workflows/${wid}/draft/submit`, { token: t.sa })).status).toBe(200);
  const spec = { otherwise: wid, rules: [{ name: "Quarterly", when: { all: [{ field: "project.name", op: "eq", value: "Quarterly" }] }, workflowId: wid }] };
  expect((await call("PUT", route, { token: t.sa, body: { spec } })).status).toBe(200);
  expect((await call("POST", `${route}/draft/submit`, { token: t.sa })).status).toBe(200);
  const hold = await holdTx(tx => xactLock(tx, "spaceAdmins"));
  try {
    const all = Promise.all([archive(p.id), call("POST", `/v1/workflows/${wid}/review/approve`, { token: t.a1, body: {} }),
      call("POST", `${route}/review/approve`, { token: t.a1, body: {} })]);
    const waited = await lockWaiters(3, "%pg_advisory_xact_lock%");
    const available = await db.transaction(async tx => {
      const tables = [
        tx.select({ id: projects.id }).from(projects).where(eq(projects.id, p.id)),
        tx.select({ id: workflows.id }).from(workflows).where(eq(workflows.id, wid)),
        tx.select({ id: workflowVersions.id }).from(workflowVersions).where(and(eq(workflowVersions.workflowId, wid), eq(workflowVersions.status, "in_review"))),
        tx.select({ id: approvalBindings.module }).from(approvalBindings).where(eq(approvalBindings.module, "projects")),
        tx.select({ id: approvalBindingVersions.id }).from(approvalBindingVersions).where(and(eq(approvalBindingVersions.module, "projects"), eq(approvalBindingVersions.status, "in_review"))),
      ];
      return Promise.all(tables.map(query => query.for("update", { skipLocked: true }).then(rows => rows.length)));
    });
    await hold.commit();
    const [held, workflow, binding] = await all;
    expect(waited).toBe(true);
    expect(available).toEqual([1, 1, 1, 1, 1]);
    expect([held.status, workflow.status, binding.status]).toEqual([200, 200, 200]);
    expect((await json<ProjectDto>(held)).pendingApproval).toBeTruthy();
    expect(await db.$count(approvalRequests, eq(approvalRequests.subjectId, p.id))).toBe(1);
    expect(await db.$count(workflowVersions, and(eq(workflowVersions.workflowId, wid), eq(workflowVersions.version, 2), eq(workflowVersions.status, "published")))).toBe(1);
    expect(await db.$count(approvalBindingVersions, and(eq(approvalBindingVersions.module, "projects"), eq(approvalBindingVersions.version, 2), eq(approvalBindingVersions.status, "published")))).toBe(1);
  } finally { await hold.rollback(); }
});

it.each(["logout", "revoke"])("rechecks the project archive actor after the shared gate: %s", async reason => {
  const p = await project("Expenses");
  const who = await idOf("asker");
  const hold = await holdTx(tx => xactLock(tx, "spaceAdmins"));
  try {
    const pending = archive(p.id);
    const waited = await lockWaiters(1, "%pg_advisory_xact_lock%");
    if (reason === "logout") expect((await call("POST", "/v1/auth/logout", { token: t.asker })).status).toBe(200);
    await hold.commit(async tx => {
      if (reason === "revoke") await tx.delete(userRoles).where(eq(userRoles.userId, who));
    });
    expect((await pending).status).toBe(reason === "logout" ? 401 : 403);
    expect(waited).toBe(true);
    expect(await statusOf(p.id)).toBe("active");
    expect(await db.$count(approvalRequests, eq(approvalRequests.subjectId, p.id))).toBe(0);
    expect(await db.$count(activity, and(eq(activity.targetId, p.id), eq(activity.action, "project.update")))).toBe(0);
  } finally { await hold.rollback(); }
});

it("rejects an unauthorized override before looking up a missing or invisible request", async () => {
  await bound([one([ids.a1])]);
  const p = await project("Override access");
  const rq = (await json<ProjectDto>(archive(p.id))).pendingApproval!;
  expect((await decide(Bun.randomUUIDv7(), "override", t.viewer, { reason: "Override" })).status).toBe(403);
  expect((await view(rq, t.viewer)).status).toBe(404);
  expect((await decide(rq, "override", t.viewer, { reason: "Override" })).status).toBe(403);
});

it("rejects an unauthorized override before waiting on a held request row, including a just-demoted Superadmin", async () => {
  await bound([one([ids.a1])]);
  const p = await project("Locked override");
  const rq = (await json<ProjectDto>(archive(p.id))).pendingApproval!;
  const sa = await idOf("superadmin");
  const gate = await holdTx(tx => xactLock(tx, "spaceAdmins"));
  const row = await holdTx(tx => tx.select().from(approvalRequests).where(eq(approvalRequests.id, rq)).for("update"));
  try {
    const blocked = decide(rq, "override", t.sa, { reason: "Override" });
    expect(await lockWaiters(1, "%pg_advisory_xact_lock%")).toBe(true);
    await gate.commit(tx => tx.delete(userRoles).where(eq(userRoles.userId, sa)));
    const first = await Promise.race([
      blocked.then(r => r.status),
      lockWaiters(1, '%"approval_requests"%for update%').then(waited => waited ? "locked" : "no response"),
    ]);
    await row.commit();
    expect((await blocked).status).toBe(403);
    expect(first).toBe(403);
  } finally {
    await row.rollback();
    await gate.rollback();
  }
});

it("returns unauthenticated for a denied override logged out behind the shared gate without waiting on its request row", async () => {
  await bound([one([ids.a1])]);
  const p = await project("Expired denied override");
  const rq = (await json<ProjectDto>(archive(p.id))).pendingApproval!;
  const gate = await holdTx(tx => xactLock(tx, "spaceAdmins"));
  const row = await holdTx(tx => tx.select().from(approvalRequests).where(eq(approvalRequests.id, rq)).for("update"));
  try {
    const blocked = decide(rq, "override", t.viewer, { reason: "Override" });
    expect(await lockWaiters(1, "%pg_advisory_xact_lock%")).toBe(true);
    expect((await call("POST", "/v1/auth/logout", { token: t.viewer })).status).toBe(200);
    await gate.commit();
    const first = await Promise.race([
      blocked.then(r => r.status),
      lockWaiters(1, '%"approval_requests"%for update%').then(waited => waited ? "locked" : "no response"),
    ]);
    await row.commit();
    const response = await blocked;
    expect(response.status).toBe(401);
    expect((await err(response)).code).toBe("unauthenticated");
    expect(first).toBe(401);
    expect(await statusOf(p.id)).toBe("active");
    expect(await db.$count(activity, and(eq(activity.targetId, rq), eq(activity.action, "approval.override")))).toBe(0);
  } finally {
    await row.rollback();
    await gate.rollback();
  }
});

it.each(["logout", "demotion"])("rechecks the override actor after waiting on the request row: %s", async change => {
  await bound([one([ids.a1])]);
  const p = await project("Override session");
  const rq = (await json<ProjectDto>(archive(p.id))).pendingApproval!;
  const sa = await idOf("superadmin");
  const hold = await holdTx(tx => tx.select().from(approvalRequests).where(eq(approvalRequests.id, rq)).for("update"));
  try {
    const result = decide(rq, "override", t.sa, { reason: "Override" });
    expect(await lockWaiters(1, '%"approval_requests"%for update%')).toBe(true);
    if (change === "logout") expect((await call("POST", "/v1/auth/logout", { token: t.sa })).status).toBe(200);
    await hold.commit(async tx => {
      if (change === "demotion") await tx.delete(userRoles).where(eq(userRoles.userId, sa));
    });
    expect((await result).status).toBe(change === "logout" ? 401 : 403);
    expect(await statusOf(p.id)).toBe("active");
    expect(await db.$count(activity, and(eq(activity.targetId, rq), eq(activity.action, "approval.override")))).toBe(0);
  } finally { await hold.rollback(); }
});
