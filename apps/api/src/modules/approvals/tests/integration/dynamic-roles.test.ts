import { beforeEach, expect, it } from "bun:test";
import type { Page } from "@starterkit/shared/contracts/common";
import type { RoleDto } from "@starterkit/shared/contracts/rbac";
import { DraftChainSpec } from "@starterkit/shared/contracts/workflows";
import { spaceRoleOf } from "@starterkit/shared/workflows";
import { eq } from "drizzle-orm";
import { call, resetData, signIn } from "../../../../../test/helpers/app";
import { holdTx, lockWaiters } from "../../../../../test/helpers/db";
import { xactLock } from "../../../../kernel/locks";
import { db } from "../../../../kernel/db";
import { roles, userRoles } from "../../../rbac";
import { spaceMembers, spaces } from "../../../spaces";
import { users } from "../../../users";
import { approvalRequests, workflows, workflowVersions } from "../../schema";
import { approversOf } from "../../requests";

beforeEach(resetData);
const spec = (role: string) => ({ name: "Dynamic review", levels: [{ name: "Review", groups: [{ roles: [role], users: [], need: { kind: "any" as const } }] }] });
const json = async <T>(r: Promise<Response>) => await (await r).json() as T;

it("accepts immutable UUID selectors while preserving the global role name limit", () => {
  const id = crypto.randomUUID();
  expect(spaceRoleOf("space:" + id)).toBe(id);
  expect(DraftChainSpec.safeParse(spec("space:" + "a".repeat(40))).success).toBe(true);
  expect(DraftChainSpec.safeParse(spec("a".repeat(41))).success).toBe(false);
  expect(DraftChainSpec.safeParse(spec("space:" + "!".repeat(35))).success).toBe(false);
});

it("loads scoped options and validates UUID references again after the draft role is deleted", async () => {
  const token = await signIn("superadmin");
  const role = await json<RoleDto>(call("POST", "/v1/roles", { token, body: { name: "Risk review", permissions: [] } }));
  const input = spec("space:" + role.key);
  const create = await call("POST", "/v1/workflows", { token, body: { spec: input } });
  expect(create.status).toBe(201);
  const { id } = await create.json() as { id: string };
  const opts = await json<Page<object>>(call("GET", "/v1/workflows/space-roles?q=Risk", { token }));
  expect(opts.items).toEqual([{ key: role.key, name: "Risk review", can: [], assignable: true, blockedReason: null }]);
  const [s] = await db.insert(spaces).values({ id: crypto.randomUUID(), name: "Unique space", code: "s1" }).returning();
  const path = "/v1/spaces/" + s!.id + "/roles?q=Risk";
  expect(await json<Page<object>>(call("GET", path, { token }))).toMatchObject({ items: opts.items });
  expect((await call("GET", "/v1/workflows/space-roles?pageSize=1000")).status).toBe(400);
  expect((await call("DELETE", "/v1/roles/" + role.id, { token })).status).toBe(200);
  expect((await call("PATCH", "/v1/workflows/" + id + "/draft", { token, body: { spec: input } })).status).toBe(409);
  expect((await call("POST", "/v1/workflows/" + id + "/draft/submit", { token })).status).toBe(409);
});

it("matches only current active members in the selected space after a role rename, preserving legacy global names", async () => {
  const [a, b] = await db.insert(spaces).values(["s1","s2"].map(code => ({ id: crypto.randomUUID(), code, name: code }))).returning();
  const [role, legacy] = await db.insert(roles).values(["Risk", "space:legacy"].map(name => ({ id: crypto.randomUUID(), key: crypto.randomUUID(), name }))).returning();
  const [u] = await db.select().from(users).where(eq(users.username, "admin"));
  const [v] = await db.select().from(users).where(eq(users.username, "viewer"));
  await db.insert(spaceMembers).values([{ spaceId: a!.id, userId: u!.id, role: role!.key }, { spaceId: b!.id, userId: v!.id, role: role!.key }]);
  await db.insert(userRoles).values({ userId: u!.id, roleId: legacy!.id });
  await db.update(roles).set({ name: "New label" }).where(eq(roles.id, role!.id));
  const ids = (selector: string, spaceId?: string) => db.transaction(async tx => (await approversOf(tx, spec(selector).levels[0]!.groups[0]!, new Set(), spaceId ? { spaceId } : { perm: "project.view" })).map(p => p.id));
  expect(await ids("space:" + role!.key, a!.id)).toEqual([u!.id]);
  expect(await ids("space:" + role!.key, b!.id)).toEqual([v!.id]);
  expect(await ids("space:" + role!.key)).toEqual([]);
  expect(await ids("space:legacy")).toEqual([u!.id]);
  await db.update(users).set({ isActive: false }).where(eq(users.id, u!.id));
  expect(await ids("space:" + role!.key, a!.id)).toEqual([]);
});

it("a draft save waiting on an access change requires the same live editing session", async () => {
  const token = await signIn("admin");
  const { id } = await json<{ id: string }>(call("POST", "/v1/workflows", { token, body: { spec: spec("Admin") } }));
  const hold = await holdTx(tx => xactLock(tx, "spaceAdmins"));
  try {
    const save = call("PATCH", `/v1/workflows/${id}/draft`, { token, body: { spec: spec("Viewer") } });
    expect(await lockWaiters(1, "%pg_advisory_xact_lock%")).toBe(true);
    expect((await call("POST", "/v1/auth/logout", { token })).status).toBe(200);
    await hold.commit();
    expect((await save).status).toBe(401);
  } finally { await hold.rollback(); }
});

it("an archived workflow releases its stable key only after the last frozen pending request closes", async () => {
  const token = await signIn("superadmin");
  const role = await json<RoleDto>(call("POST", "/v1/roles", { token, body: { name: "Historic role", permissions: [] } }));
  const chain = spec("space:" + role.key).levels, workflowId = crypto.randomUUID(), id = crypto.randomUUID();
  await db.insert(workflows).values({ id: workflowId, name: "Historic workflow", archivedAt: new Date() });
  await db.insert(workflowVersions).values({ id: crypto.randomUUID(), workflowId, version: 1, status: "published", spec: { name: "Historic workflow", levels: chain } });
  await db.insert(approvalRequests).values({ id, module: "projects", kind: "archive", subjectId: id, label: "Archived workflow request",
    workflowName: "Historic workflow", ruleName: "", chain });
  const remove = () => call("DELETE", "/v1/roles/" + role.id, { token });
  expect((await remove()).status).toBe(409);
  await db.update(approvalRequests).set({ status: "cancelled" }).where(eq(approvalRequests.id, id));
  expect((await remove()).status).toBe(200);
  expect((await db.select().from(approvalRequests).where(eq(approvalRequests.id, id)))[0]!.chain).toEqual(chain);
});

it("the role picker reports the same delegation limits as a space member change", async () => {
  const user = (await db.select().from(users).where(eq(users.username, "viewer")))[0]!;
  const token = await signIn("viewer"), root = await signIn("superadmin"), spaceId = crypto.randomUUID();
  await db.insert(spaces).values({ id: spaceId, name: "Role picker", code: "picker" });
  await db.insert(spaceMembers).values({ spaceId, userId: user.id, role: "space_admin" });
  const path = `/v1/spaces/${spaceId}/roles`;
  const opts = await json<Page<{ key: string; assignable: boolean; blockedReason: string | null }>>(call("GET", path + "?pageSize=100", { token }));
  expect(opts.items.find(r => r.key === "space_admin")).toMatchObject({ assignable: true, can: ["member.manage"] });
  expect(opts.items.find(r => r.key === "checker")).toMatchObject({ assignable: false, blockedReason: expect.any(String) });
  expect((await call("GET", `/v1/spaces/${crypto.randomUUID()}/roles`, { token: root })).status).toBe(404);
  expect((await call("GET", path)).status).toBe(401);
  expect((await call("GET", path + "?pageSize=1000")).status).toBe(400);
  expect((await call("GET", "/v1/workflows/space-roles", { token })).status).toBe(403);
});

it("stored uppercase explicit user UUIDs still match the person they identify", async () => {
  const u = (await db.select().from(users).where(eq(users.username, "admin")))[0]!;
  const found = await db.transaction(tx => approversOf(tx, { roles: [], users: [u.id.toUpperCase()], need: { kind: "any" } }, new Set(), { perm: "project.view" }));
  expect(found.map(p => p.id)).toEqual([u.id]);
});
