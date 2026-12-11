// Cross-module access changes share one transaction lock and count effective member.manage grants.
import { beforeEach, expect, it } from "bun:test";
import { and, eq } from "drizzle-orm";
import { call, resetData, signIn } from "../../../../../test/helpers/app";
import { asAppRole } from "../../../../../test/helpers/app-role";
import { holdTx, lockWaiters } from "../../../../../test/helpers/db";
import { db } from "../../../../kernel/db";
import { xactLock } from "../../../../kernel/locks";
import { approvalRequests, assertRoleUnreferenced, workflows, workflowVersions } from "../../../approvals";
import { activity } from "../../../audit";
import { permissions, rolePermissions, roles } from "../../../rbac";
import { users } from "../../../users";
import { spaceMembers, spaces } from "../../schema";

let space: string, manager: string, target: string, admin: string, root: string;
const account = async (username: string) => (await db.select({ id: users.id }).from(users).where(eq(users.username, username)))[0]!.id;
const preset = async (key: string) => (await db.select().from(roles).where(eq(roles.key, key)))[0]!;
const put = (id: string, keys: string[], token = admin) => call("PUT", `/v1/spaces/${space}/members/${id}`, { token, body: { roles: keys } });
const member = (userId: string, role: string) => db.insert(spaceMembers).values({ userId, role, spaceId: space });
const patch = (id: string, body: unknown, token = root) => call("PATCH", `/v1/roles/${id}`, { token, body });
const code = async (r: Response) => (await r.json() as { error?: { code: string } }).error?.code;
const custom = async (name: string, grants: string[] = []) => {
  const id = Bun.randomUUIDv7();
  await db.insert(roles).values({ id, key: id, name });
  if (grants.length) await db.insert(rolePermissions).values(grants.map(permission => ({ roleId: id, permission })));
  return id;
};

beforeEach(async () => {
  await resetData();
  await db.delete(activity);
  space = Bun.randomUUIDv7();
  await db.insert(spaces).values({ id: space, code: "finance", name: "Finance" });
  manager = await account("viewer");
  target = await account("google");
  admin = await signIn("admin");
  root = await signIn("superadmin");
});

it("a local manager can delegate only their own role keys, including permission-free keys", async () => {
  await member(manager, "space_admin");
  const local = await signIn("viewer");
  expect((await put(target, ["maker"], local)).status).toBe(403);
  expect((await put(manager, ["space_admin", "checker"], local)).status).toBe(403);
  await member(manager, "maker");
  expect((await put(target, ["maker"], local)).status).toBe(200);
  await member(target, "checker");
  expect((await put(target, ["maker"], local)).status).toBe(403);
});

it("checks the scoped capabilities carried by every added or removed role and unions authorized delegation sets", async () => {
  await db.insert(permissions).values({ name: "member.inspect", position: 999 });
  const key = await custom("Inspector", ["member.inspect"]);
  await member(manager, "space_admin");
  expect((await put(target, [key])).status).toBe(403);
  await member(target, key);
  expect((await put(target, ["checker"])).status).toBe(403);
  const actor = await account("admin");
  await member(actor, key);
  expect((await put(target, ["checker"])).status).toBe(403);
  await member(actor, "space_admin");
  expect((await put(target, ["checker"])).status).toBe(200);
});

it("provisions a creator atomically and refuses a customized preset that cannot be delegated", async () => {
  const create = (key: string) => call("POST", "/v1/spaces", { token: admin, body: { name: key, code: key } });
  const made = await create("sales");
  expect(made.status).toBe(201);
  const { id } = await made.json() as { id: string };
  expect(await db.select().from(spaceMembers).where(eq(spaceMembers.spaceId, id))).toMatchObject([{ userId: await account("admin"), role: "space_admin" }]);
  await db.insert(permissions).values({ name: "member.special", position: 999 });
  const roleId = (await preset("space_admin")).id;
  await db.insert(rolePermissions).values({ roleId, permission: "member.special" });
  expect((await create("engineering")).status).toBe(409);
  await db.delete(rolePermissions).where(eq(rolePermissions.roleId, roleId));
  expect((await create("ops")).status).toBe(409);
  expect(await db.$count(spaces)).toBe(2);
});

it("requires an active first manager and lets global management repair a legacy managerless space", async () => {
  expect(await code(await put(target, ["viewer"]))).toBe("last_space_admin");
  expect(await code(await put(await account("inactive"), ["space_admin"]))).toBe("last_space_admin");
  await member(manager, "viewer");
  const key = await custom("Custom manager", ["member.manage"]);
  expect((await put(target, [key])).status).toBe(200);
  expect(await code(await put(target, ["checker"]))).toBe("last_space_admin");
  expect(await code(await call("DELETE", `/v1/roles/${key}`, { token: root }))).toBe("role_in_use");
});

it("previews manager impact without changes and recalculates against current memberships on save", async () => {
  const key = await custom("Custom manager", ["member.manage"]);
  await member(manager, key);
  await member(target, "space_admin");
  const body = { remove: ["member.manage"] };
  const preview = (token: string) => call("POST", `/v1/roles/${key}/impact`, { token, body });
  expect((await preview(await signIn("viewer"))).status).toBe(403);
  expect(await (await preview(root)).json()).toEqual({ memberCount: 1, spaceCount: 1, blocked: false });
  expect((await put(target, ["viewer"])).status).toBe(200);
  expect(await (await preview(root)).json()).toEqual({ memberCount: 1, spaceCount: 1, blocked: true });
  expect(await code(await patch(key, body))).toBe("last_space_admin");
  expect(await db.$count(activity, eq(activity.action, "role.update"))).toBe(0);
  expect(await db.$count(rolePermissions, eq(rolePermissions.roleId, key))).toBe(1);
});

it.each([false, true])("role edits and deactivation preserve one effective manager under concurrency (bulk %s)", async bulk => {
  const key = await custom("Custom manager", ["member.manage"]);
  await member(manager, key);
  await member(target, "space_admin");
  const hold = await holdTx(tx => xactLock(tx, "spaceAdmins"));
  try {
    const both = Promise.all([patch(key, { remove: ["member.manage"] }), bulk
      ? call("POST", "/v1/users/bulk", { token: root, body: { ids: [target], action: "deactivate" } })
      : call("POST", `/v1/users/${target}/status`, { token: root, body: { active: false } })]);
    const waited = await lockWaiters(2, "%pg_advisory_xact_lock%");
    await hold.commit();
    const [edit, deactivation] = await both;
    expect(waited).toBe(true);
    if (bulk && edit.ok) expect(await deactivation.json()).toMatchObject({ skipped: [{ id: target, code: "last_space_admin" }] });
    else expect([edit.status, deactivation.status].sort()).toEqual([200, 409]);
    expect(await db.$count(activity, eq(activity.action, "role.update")) + await db.$count(activity, eq(activity.action, "user.deactivate"))).toBe(1);
  } finally { await hold.rollback(); }
});

it("uses the requesting session after a role edit waits on the common lock", async () => {
  const role = await preset("viewer");
  const hold = await holdTx(tx => xactLock(tx, "spaceAdmins"));
  try {
    const edit = patch(role.id, { name: "Renamed" });
    expect(await lockWaiters(1, "%pg_advisory_xact_lock%")).toBe(true);
    expect((await call("POST", "/v1/auth/logout", { token: root })).status).toBe(200);
    await hold.commit();
    expect((await edit).status).toBe(401);
    expect((await preset("viewer")).name).toBe(role.name);
  } finally { await hold.rollback(); }
});

it("protects live selectors and frozen pending selectors, allowing stable-key and case-only renames", async () => {
  const key = await custom("Reviewer");
  const chain = (role: string) => [{ name: "", groups: [{ roles: [role], users: [], need: { kind: "any" } }] }];
  const id = Bun.randomUUIDv7(), versionId = Bun.randomUUIDv7();
  await db.insert(workflows).values({ id, name: "Review" });
  await db.insert(workflowVersions).values({ id: versionId, workflowId: id, version: 1, status: "published", spec: { levels: chain("REVIEWER") } });
  expect(await code(await patch(key, { name: "New label" }))).toBe("role_in_use");
  expect((await patch(key, { name: "REVIEWER" })).status).toBe(200);
  await db.update(workflowVersions).set({ spec: { levels: chain(`space:${key}`) } }).where(eq(workflowVersions.id, versionId));
  expect(await (await patch(key, { name: "New label" })).json()).toMatchObject({ key, name: "New label" });
  expect(await code(await call("DELETE", `/v1/roles/${key}`, { token: root }))).toBe("role_in_use");
  await db.update(workflows).set({ archivedAt: new Date() }).where(eq(workflows.id, id));
  const requestId = Bun.randomUUIDv7();
  await db.insert(approvalRequests).values({ id: requestId, spaceId: space, module: "test", kind: "review", subjectId: key, label: "Review", workflowName: "Review", ruleName: "", chain: chain("New label") });
  expect(await code(await patch(key, { name: "Finishing" }))).toBe("role_in_use");
  expect(await db.select({ chain: approvalRequests.chain }).from(approvalRequests).where(eq(approvalRequests.id, requestId))).toEqual([{ chain: chain("New label") }]);
  await db.update(approvalRequests).set({ status: "approved" }).where(and(eq(approvalRequests.id, requestId), eq(approvalRequests.status, "pending")));
  expect((await call("DELETE", `/v1/roles/${key}`, { token: root })).status).toBe(200);
});

it("a queued membership edit sees a changed manager role definition", async () => {
  const key = await custom("Member steward", ["member.manage"]);
  await member(manager, key);
  await member(manager, "viewer");
  await member(target, "space_admin");
  const local = await signIn("viewer");
  const hold = await holdTx(tx => xactLock(tx, "spaceAdmins"));
  try {
    const saving = put(await account("apple"), ["viewer"], local);
    const waited = await lockWaiters(1, "%pg_advisory_xact_lock%");
    await hold.commit(tx => tx.delete(rolePermissions).where(eq(rolePermissions.roleId, key)));
    expect((await saving).status).toBe(403);
    expect(waited).toBe(true);
    expect(await db.$count(activity, eq(activity.action, "space.member_set"))).toBe(0);
  } finally { await hold.rollback(); }
});

it("a waiting global role grant rechecks the actor's route permission", async () => {
  const actorRole = (await db.select().from(roles).where(eq(roles.name, "Admin")))[0]!;
  const hold = await holdTx(tx => xactLock(tx, "spaceAdmins"));
  try {
    const grant = call("PATCH", `/v1/users/${target}`, { token: admin, body: { roles: ["Viewer"] } });
    const waited = await lockWaiters(1, "%pg_advisory_xact_lock%");
    await hold.commit(tx => tx.delete(rolePermissions).where(and(eq(rolePermissions.roleId, actorRole.id), eq(rolePermissions.permission, "user.edit"))));
    expect((await grant).status).toBe(403);
    expect(waited).toBe(true);
    expect(await db.$count(activity, eq(activity.action, "user.update"))).toBe(0);
  } finally { await hold.rollback(); }
});

it("a role deletion and publication naming that role cannot both commit", async () => {
  const key = await custom("Workflow reviewers");
  const spec = { name: "Delegate expenses", levels: [{ name: "Review", groups: [{ roles: ["Workflow reviewers"], users: [], need: { kind: "any" } }] }] };
  const created = await call("POST", "/v1/workflows", { token: admin, body: { spec } });
  const { id } = await created.json() as { id: string };
  expect((await call("POST", `/v1/workflows/${id}/draft/submit`, { token: admin })).status).toBe(200);
  const hold = await holdTx(tx => xactLock(tx, "spaceAdmins"));
  try {
    const both = Promise.all([call("POST", `/v1/workflows/${id}/review/approve`, { token: root, body: {} }),
      call("DELETE", `/v1/roles/${key}`, { token: root })]);
    const waited = await lockWaiters(2, "%pg_advisory_xact_lock%");
    await hold.commit();
    const [published, deleted] = await both;
    expect(waited).toBe(true);
    expect([published.status, deleted.status].sort()).toEqual([200, 409]);
    expect(await db.$count(workflowVersions, and(eq(workflowVersions.workflowId, id), eq(workflowVersions.status, "published")))).toBe(published.ok ? 1 : 0);
    expect(await db.$count(roles, eq(roles.id, key))).toBe(published.ok ? 1 : 0);
  } finally { await hold.rollback(); }
});


it("the reference check sees protected pending requests as the app role and restores its caller's RLS scope", async () => {
  const row = { id: Bun.randomUUIDv7(), spaceId: space, module: "test", kind: "review", subjectId: target, label: "Review", workflowName: "Review", ruleName: "",
    chain: [{ groups: [{ roles: ["Approver"] }] }] };
  await db.insert(approvalRequests).values(row);
  const viewer = await account("viewer");
  await db.transaction(async tx => {
    await asAppRole(tx);
    const visible = () => tx.$count(approvalRequests, eq(approvalRequests.id, row.id));
    expect(await visible()).toBe(0);
    await assertRoleUnreferenced(tx, viewer, { key: "maker", name: "Space maker" }, false);
    expect(await visible()).toBe(0);
    await expect(assertRoleUnreferenced(tx, viewer, { key: "test-approver", name: "Approver" }, false)).rejects.toMatchObject({ code: "role_in_use" });
    expect(await visible()).toBe(0);
  });
});

it("preserves the dedicated provisioning key while allowing another unused preset to be deleted", async () => {
  const remove = async (key: string) => call("DELETE", `/v1/roles/${(await preset(key)).id}`, { token: root });
  const protectedRole = await remove("space_admin");
  expect(protectedRole.status).toBe(409);
  expect(await protectedRole.json()).toMatchObject({ error: { code: "role_in_use", message: expect.stringContaining("creating spaces") } });
  expect((await remove("maker")).status).toBe(200);
});

it("distinguishes a space-key selector from a role whose display name looks like that selector", async () => {
  const key = await custom("Space:checker"), id = Bun.randomUUIDv7();
  await db.insert(workflows).values({ id, name: "Queue" });
  await db.insert(workflowVersions).values({ id: Bun.randomUUIDv7(), workflowId: id, version: 1, status: "published",
    spec: { levels: [{ groups: [{ roles: ["space:checker"] }] }] } });
  expect((await patch(key, { name: "Global queue" })).status).toBe(200);
  const checker = await preset("checker");
  expect(await code(await call("DELETE", `/v1/roles/${checker.id}`, { token: root }))).toBe("role_in_use");
});

it("preserves legacy prefixed global names and reserves exact built-in space tokens", async () => {
  const id = Bun.randomUUIDv7(), key = await custom("space:custom-name");
  const spec = { name: "Legacy", levels: [{ name: "Review", groups: [{ roles: ["space:custom-name"], users: [], need: { kind: "any" } }] }] };
  await db.insert(workflows).values({ id, name: "Legacy" });
  await db.insert(workflowVersions).values({ id: Bun.randomUUIDv7(), workflowId: id, version: 1, status: "in_review", spec, makerId: await account("admin"), submittedBy: await account("admin") });
  expect((await call("POST", `/v1/workflows/${id}/review/approve`, { token: root, body: {} })).status).toBe(200);
  expect(await code(await patch(key, { name: "Different name" }))).toBe("role_in_use");
});
