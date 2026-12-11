// Space-scoped approvals (review of 28 November 2026): a trigger registered with scope "space" asks inside its space's
// transaction; the request carries the space; only members of that space see it, and a group counts only members, by
// the space roles it names ("space:checker"). A small fixture trigger stands in for a space module.
import { beforeAll, beforeEach, describe, expect, it } from "bun:test";
import type { ApprovalRowDto, RequestViewDto } from "@starterkit/shared/contracts/approvals";
import type { Page } from "@starterkit/shared/contracts/common";
import type { WorkflowDetailDto } from "@starterkit/shared/contracts/workflows";
import type { Level } from "@starterkit/shared/workflows";
import { eq, sql } from "drizzle-orm";
import { call, resetData, signIn } from "../../../../../test/helpers/app";
import { xactLock } from "../../../../kernel/locks";
import { holdTx, lockWaiters } from "../../../../../test/helpers/db";
import { asAppRole } from "../../../../../test/helpers/app-role";
import { db, type InTx } from "../../../../kernel/db";
import { type Ctx, resolveSession } from "../../../auth";
import { spaceMembers, spaces, withSpace } from "../../../spaces";
import { users } from "../../../users";
import { registerTriggers, requestApproval } from "../..";
import { approvalBindings, approvalRequests, workflows } from "../../schema";

const json = async <T>(r: Response | Promise<Response>) => (await (await r).json()) as T;
const applied: string[] = [];
const S = Bun.randomUUIDv7(), OTHER = Bun.randomUUIDv7();
let t: Record<"asker" | "checker" | "member" | "outsider" | "sa" | "admin", string>;
let id: Record<"asker" | "checker" | "member", string>;

beforeAll(() => {
  registerTriggers([{
    module: "fixture", kind: "space_change", scope: "space", label: "Change a fixture", description: "A space's change for the tests.",
    fields: [{ key: "fixture.name", label: "Name", kind: "text" }],
    onApproved: async (_tx, _ctx, rq) => { applied.push(rq.subjectId); return { applied: true }; },
  }]);
});

const ctxOf = async (token: string): Promise<Ctx> => ({ ...(await resolveSession(token))!, client: { ip: "127.0.0.1", ua: "" }, requestId: "r" });
/** The fixture module asks for approval in its space's transaction, as a space module would. */
const ask = async (subject: string, spaceId = S, token = t.asker) => {
  const ctx = await ctxOf(token);
  return withSpace({ spaceIds: [spaceId], userId: ctx.user.id }, (tx: InTx) => requestApproval(tx, ctx, { module: "fixture", kind: "space_change", spaceId, subjectId: subject, label: `Fixture ${subject.slice(-4)}`, href: null, context: { "fixture.name": "x" } }));
};

async function person(username: string, roles: string[], spaceId = S): Promise<string> {
  const [admin] = await db.select().from(users).where(eq(users.username, "admin"));
  const uid = Bun.randomUUIDv7();
  await db.insert(users).values({ id: uid, name: username[0]!.toUpperCase() + username.slice(1), username, email: `${username}@example.com`, passwordHash: admin!.passwordHash });
  for (const role of roles) await db.insert(spaceMembers).values({ spaceId, userId: uid, role });
  return uid;
}
/** A published workflow of `levels` bound to the fixture trigger (made by the Superadmin, approved by Admin). */
async function bound(levels: Level[]) {
  const w = await json<WorkflowDetailDto>(call("POST", "/v1/workflows", { token: t.sa, body: { spec: { name: "Space check", levels } } }));
  await call("POST", `/v1/workflows/${w.id}/draft/submit`, { token: t.sa });
  await call("POST", `/v1/workflows/${w.id}/review/approve`, { token: t.admin, body: {} });
  const B = "/v1/approval-triggers/fixture/space_change";
  expect((await call("PUT", B, { token: t.sa, body: { spec: { rules: [], otherwise: w.id } } })).status).toBe(200);
  await call("POST", `${B}/draft/submit`, { token: t.sa });
  expect((await call("POST", `${B}/review/approve`, { token: t.admin, body: {} })).status).toBe(200);
}
const checkers: Level[] = [{ name: "", groups: [{ roles: ["space:checker"], users: [], need: { kind: "any" } }] }];

beforeEach(async () => {
  await resetData();
  await db.delete(workflows);
  await db.delete(approvalBindings);
  applied.length = 0;
  await db.insert(spaces).values([{ id: S, code: "ops", name: "Operations" }, { id: OTHER, code: "other", name: "Other" }]);
  id = { asker: await person("asker", ["maker"]), checker: await person("checker", ["checker"]), member: await person("member", ["viewer"]) };
  t = { asker: await signIn("asker"), checker: await signIn("checker"), member: await signIn("member"), outsider: await signIn("admin"), sa: await signIn("superadmin"), admin: await signIn("admin") };
});

describe("a space-scoped trigger", () => {
  it("the request carries its space; a checker of that space decides it; the change is made", async () => {
    await bound(checkers);
    const rq = (await ask("0190f5a0-0000-7000-8000-000000000001"))!.id;
    expect((await db.select({ s: approvalRequests.spaceId }).from(approvalRequests).where(eq(approvalRequests.id, rq)))[0]!.s).toBe(S);
    const mine = await json<Page<ApprovalRowDto>>(call("GET", "/v1/approvals?mine=1&status=pending", { token: t.checker }));
    expect(mine.items.map((x) => [x.id, x.blocked])).toEqual([[rq, null]]);
    expect(await json(call("POST", `/v1/approval-requests/${rq}/approve`, { token: t.checker, body: {} }))).toEqual({ status: "approved" });
    expect(applied).toEqual(["0190f5a0-0000-7000-8000-000000000001"]);
  });

  it("a non-member never sees or decides it, whatever their global role; a member without the role sees but can't decide", async () => {
    await bound(checkers);
    const rq = (await ask("0190f5a0-0000-7000-8000-000000000002"))!.id;
    expect((await json<Page<ApprovalRowDto>>(call("GET", "/v1/approvals", { token: t.outsider }))).items).toEqual([]);
    expect((await call("GET", `/v1/approval-requests/${rq}`, { token: t.outsider })).status).toBe(404);
    expect((await call("POST", `/v1/approval-requests/${rq}/approve`, { token: t.outsider, body: {} })).status).toBe(404);
    const v = await json<RequestViewDto>(call("GET", `/v1/approval-requests/${rq}`, { token: t.member }));
    expect(v.blocked).toBe("Level 1 waits for 1 of Checker in the space.");
    expect(v.levels[0]!.groups[0]!.approvers.map((p) => p.id)).toEqual([id.checker]);
    expect((await call("POST", `/v1/approval-requests/${rq}/approve`, { token: t.member, body: {} })).status).toBe(403);
    expect((await json<Page<ApprovalRowDto>>(call("GET", "/v1/approvals", { token: t.sa }))).items.map((x) => x.id)).toEqual([rq]);
  });

  it("a group counts members only: a named person outside the space can't approve, so the request is refused", async () => {
    const [outsider] = await db.select({ id: users.id }).from(users).where(eq(users.username, "admin"));
    await bound([{ name: "", groups: [{ roles: [], users: [outsider!.id], need: { kind: "any" } }] }]);
    const e = await ask("0190f5a0-0000-7000-8000-000000000003").catch((x: unknown) => x as Error);
    expect((e as Error).message).toBe("Level 1 of the “Space check” workflow has nobody else who can approve it. Ask a workflow manager to fix it.");
    // the same person, once a member, counts
    await db.insert(spaceMembers).values({ spaceId: S, userId: outsider!.id, role: "viewer" });
    expect(await ask("0190f5a0-0000-7000-8000-000000000003")).toMatchObject({ id: expect.any(String) });
  });

  it("asks only with its space, and a global trigger never takes one", async () => {
    await bound(checkers);
    const ctx = await ctxOf(t.asker);
    const e = await withSpace({ spaceIds: [S], userId: ctx.user.id }, (tx) => requestApproval(tx, ctx, { module: "fixture", kind: "space_change", subjectId: "s", label: "x", href: null, context: {} })).catch((x: unknown) => x as Error);
    expect((e as Error).message).toBe("approval trigger fixture.space_change is space-scoped: ask with its spaceId");
    const g = await db.transaction((tx) => requestApproval(tx, ctx, { module: "projects", kind: "archive", spaceId: S, subjectId: "p", label: "x", href: null, context: {} })).catch((x: unknown) => x as Error);
    expect((g as Error).message).toBe("approval trigger projects.archive is global: ask without a spaceId");
  });
});

describe("row level security of approval_requests (as the app role)", () => {
  it("a global request is seen in any transaction; a space's only where its space is in scope; nobody writes another space's", async () => {
    await bound(checkers);
    const spaceRq = (await ask("0190f5a0-0000-7000-8000-000000000004"))!.id;
    const globalRq = Bun.randomUUIDv7();
    await db.insert(approvalRequests).values({ id: globalRq, module: "projects", kind: "archive", subjectId: Bun.randomUUIDv7(), label: "G", workflowName: "W", ruleName: "R", chain: [] });
    const seen = (spaceIds: string[]) => withSpace({ spaceIds, userId: id.checker }, async (tx) => {
      await asAppRole(tx);
      return (await tx.select({ id: approvalRequests.id }).from(approvalRequests)).map((r) => r.id).sort();
    });
    expect(await seen([])).toEqual([globalRq]);
    expect(await seen([OTHER])).toEqual([globalRq]);
    expect(await seen([S])).toEqual([globalRq, spaceRq].sort());
    const denied = await withSpace({ spaceIds: [OTHER], userId: id.checker }, async (tx) => {
      await asAppRole(tx);
      await tx.insert(approvalRequests).values({ id: Bun.randomUUIDv7(), spaceId: S, module: "fixture", kind: "space_change", subjectId: "z", label: "Z", workflowName: "W", ruleName: "R", chain: [] });
    }).then(() => null, (x: unknown) => x as { cause?: { errno?: string }; errno?: string });
    expect(denied?.cause?.errno ?? denied?.errno).toBe("42501"); // the policy's WITH CHECK
    expect(await db.$count(approvalRequests, sql`${approvalRequests.subjectId} = 'z'`)).toBe(0);
  });
});

it("the space request service waits for the shared gate before reading the live binding for share", async () => {
  await bound(checkers);
  const hold = await holdTx(tx => xactLock(tx, "spaceAdmins"));
  try {
    const pending = ask(Bun.randomUUIDv7());
    const waited = await lockWaiters(1, "%pg_advisory_xact_lock%");
    const available = await db.transaction(tx => tx.select({ module: approvalBindings.module }).from(approvalBindings)
      .where(eq(approvalBindings.module, "fixture")).for("update", { skipLocked: true }));
    await hold.commit();
    expect(await pending).toMatchObject({ id: expect.any(String) });
    expect(waited).toBe(true);
    expect(available).toEqual([{ module: "fixture" }]);
  } finally { await hold.rollback(); }
});
