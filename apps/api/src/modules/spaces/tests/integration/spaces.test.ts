// /v1/spaces*: the per-space guard ({ space, or }), check order, membership, the last space_admin, activity entries.
import type { AuthContextDto } from "@starterkit/shared/contracts/auth";
import { beforeEach, describe, expect, it } from "bun:test";
import type { Page } from "@starterkit/shared/contracts/common";
import type { SpaceCandidateDto, SpaceMemberDto, SpaceRowDto, UserSpaceDto } from "@starterkit/shared/contracts/spaces";
import { ANY_MEMBER, SPACE_ACTION, SPACE_ROLES, type SpaceRole } from "@starterkit/shared/spaces";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { api, call, platformAdmin, request, resetData, signIn } from "../../../../../test/helpers/app";
import { holdTx, lockWaiters } from "../../../../../test/helpers/db";
import { db } from "../../../../kernel/db";
import { xactLock } from "../../../../kernel/locks";
import { activity } from "../../../audit";
import { guard, sessions } from "../../../auth";
import { permissions, rolePermissions, roles, userRoles } from "../../../rbac";
import { users } from "../../../users";
import { spaceAccessOf } from "../../access";
import { spaceMembers, spaces } from "../../schema";

const code = async (r: Response) => ((await r.json()) as { error: { code: string } }).error.code;
const idOf = async (username: string) => (await db.select({ id: users.id }).from(users).where(eq(users.username, username)))[0]!.id;
const rolesIn = async (spaceId: string, userId: string) =>
  (await db.select({ role: spaceMembers.role }).from(spaceMembers).where(and(eq(spaceMembers.spaceId, spaceId), eq(spaceMembers.userId, userId)))).map((r) => r.role).sort();
const admins = async (spaceId: string) => db.$count(spaceMembers, and(eq(spaceMembers.spaceId, spaceId), eq(spaceMembers.role, "space_admin")));
const acts = () => db.select({ action: activity.action, targetType: activity.targetType, targetId: activity.targetId, before: activity.before, after: activity.after })
  .from(activity).orderBy(asc(activity.at), asc(activity.id));

let A: string, B: string, sa: string;
const space = async (code: string, name: string) => {
  const id = Bun.randomUUIDv7();
  await db.insert(spaces).values({ id, code, name });
  return id;
};
const member = (spaceId: string, userId: string, ...roles: SpaceRole[]) => db.insert(spaceMembers).values(roles.map((role) => ({ spaceId, userId, role })));

beforeEach(async () => {
  await resetData();
  await db.delete(activity);
  A = await space("finance", "Finance");
  B = await space("sales", "Sales");
  sa = await platformAdmin(); // space.manage, no space role, not a Superadmin (a Superadmin opens every space: own tests below)
});

const get = (path: string, token?: string) => call("GET", path, { token });
const put = (s: string, u: string, body: unknown, token: string) => call("PUT", `/v1/spaces/${s}/members/${u}`, { token, body });
const del = (s: string, u: string, token: string) => call("DELETE", `/v1/spaces/${s}/members/${u}`, { token });
const listCodes = async (token: string) => ((await (await get("/v1/spaces", token)).json()) as Page<SpaceRowDto>).items.map((s) => [s.code, s.roles]);

describe("GET /v1/spaces", () => {
  it("a member lists only their spaces; space.view lists all", async () => {
    await member(A, await idOf("viewer"), "viewer", "maker");
    expect(await listCodes(await signIn("viewer"))).toEqual([["finance", ["maker", "viewer"]]]);
    expect(await listCodes(await signIn("google"))).toEqual([]);
    expect(await listCodes(sa)).toEqual([["finance", []], ["sales", []]]);
    expect((await get("/v1/spaces")).status).toBe(401);
  });

  it("aligns role names with keys and reports scoped member-management capability", async () => {
    const viewer = await idOf("viewer");
    await member(A, viewer, "viewer", "maker");
    await member(B, viewer, "space_admin");
    await db.update(roles).set({ name: "Production maker" }).where(eq(roles.name, "Space maker"));
    const token = await signIn("viewer");
    const first = { id: A, roles: ["maker", "viewer"], roleNames: ["Production maker", "Space viewer"], can: [] };
    const second = { id: B, roles: ["space_admin"], roleNames: ["Space admin"], can: ["member.manage"] };
    const list = await get("/v1/spaces", token);
    expect((await list.json()) as Page<SpaceRowDto>).toMatchObject({ items: [first, second] });
    expect(await (await get(`/v1/spaces/${A}`, token)).json()).toMatchObject(first);
    expect(await (await get(`/v1/spaces/${B}`, token)).json()).toMatchObject(second);
    expect(await (await get(`/v1/spaces/${A}`, sa)).json()).toMatchObject({ roles: [], roleNames: [], can: [] });
    expect(await (await get(`/v1/spaces/${A}/members`, sa)).json()).toMatchObject({ items: [{ userId: viewer, roles: first.roles, roleNames: first.roleNames }] });
    expect(await (await get(`/v1/users/${viewer}/spaces`, sa)).json()).toMatchObject({ items: [{ spaceId: A, roles: first.roles, roleNames: first.roleNames }, { spaceId: B, roles: second.roles, roleNames: second.roleNames }] });
    expect(await (await put(A, viewer, { roles: ["maker", "viewer"] }, sa)).json()).toMatchObject({ roles: first.roles, roleNames: first.roleNames });
  });

  it("omits actions from space navigation while a password change is due", async () => {
    const viewer = await idOf("viewer");
    await member(A, viewer, "space_admin");
    await db.update(users).set({ mustChangePassword: true }).where(eq(users.id, viewer));
    const token = await signIn("viewer");
    const access = await spaceAccessOf(db, viewer, A);
    expect(access.roles).toEqual(["space_admin"]);
    expect([...access.can]).toEqual([]);
    const response = await get("/v1/spaces", token);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ items: [{ id: A, roles: ["space_admin"], can: [] }] });
  });

  it("resolves custom role keys and scoped actions from this space alone on each request", async () => {
    const viewer = await idOf("viewer"), key = Bun.randomUUIDv7();
    await db.insert(permissions).values({ name: "member.inspect", position: 999 });
    await db.insert(roles).values({ id: key, key, name: "Inspector" });
    await db.insert(rolePermissions).values(["member.inspect", "user.edit"].map((permission) => ({ roleId: key, permission })));
    await db.insert(spaceMembers).values({ userId: viewer, role: key, spaceId: A });
    const token = await signIn("viewer");
    const app = api().use(guard).get("/v1/spaces/:spaceId/data", ({ ctx }) => [...ctx.space!.can], { guard: { space: "member.inspect" } });
    const read = (id: string, t = token) => request(app, `/v1/spaces/${id}/data`, { headers: { "X-Internal-Token": process.env.INTERNAL_API_TOKEN!, Authorization: `Bearer ${t}` } });
    expect(await (await read(A)).json()).toEqual(["member.inspect"]);
    // The global actor cannot remove member.inspect, which its roles do not grant.
    expect((await put(A, viewer, { roles: ["maker"] }, sa)).status).toBe(403);
    expect((await del(A, viewer, sa)).status).toBe(403);
    expect((await read(B)).status).toBe(403);
    expect((await read(A, sa)).status).toBe(403);
    expect((await read(A, await signIn("superadmin"))).status).toBe(200);
    const detail = { roles: [key], roleNames: ["Inspector"], can: ["member.inspect"] };
    expect(await (await get(`/v1/spaces/${A}`, token)).json()).toMatchObject(detail);
    expect(await (await get("/v1/spaces", token)).json()).toMatchObject({ items: [detail] });
    expect((await call("POST", "/v1/users/bulk", { token, body: { action: "deactivate", ids: [viewer] } })).status).toBe(403);
    const context = await (await get("/v1/auth/context", token)).json() as AuthContextDto;
    expect(context.permissions).not.toContain("user.edit");
    expect(context.grantablePermissions).not.toContain("member.inspect");
    await db.delete(rolePermissions).where(and(eq(rolePermissions.roleId, key), eq(rolePermissions.permission, "member.inspect")));
    expect((await read(A)).status).toBe(403);
  });

  it("rechecks management after acquiring the space row lock for a metadata change", async () => {
    const viewer = await idOf("viewer");
    await member(A, viewer, "space_admin");
    const token = await signIn("viewer");
    const holder = await holdTx((tx) => tx.select().from(spaces).where(eq(spaces.id, A)).for("update"));
    try {
      const patch = call("PATCH", `/v1/spaces/${A}`, { token, body: { name: "Renamed" } });
      expect(await lockWaiters(1, "%spaces%for update%")).toBe(true);
      await holder.commit((tx) => tx.delete(spaceMembers).where(and(eq(spaceMembers.spaceId, A), eq(spaceMembers.userId, viewer))));
      expect((await patch).status).toBe(403);
      expect(await acts()).toEqual([]);
    } finally {
      await holder.rollback();
    }
  });

  it("checks a well-formed role key against the catalog after finding the target", async () => {
    const custom = Bun.randomUUIDv7();
    const response = await put(A, Bun.randomUUIDv7(), { roles: ["maker", custom] }, sa);
    expect(response.status).toBe(404);
    expect((await put(A, await idOf("google"), { roles: [custom] }, sa)).status).toBe(400);
    expect(await acts()).toEqual([]);
  });

  it.each([["sort=code"], ["pageSize=10"], ["page=1001"]])("rejects %s with 400 before the guard", async (qs) => {
    expect((await get(`/v1/spaces?${qs}`)).status).toBe(400);
    expect((await get(`/v1/spaces/${A}/members?${qs}`)).status).toBe(400);
  });

  it("q matches code or name; sort -name", async () => {
    const page = async (qs: string) => ((await (await get(`/v1/spaces?${qs}`, sa)).json()) as Page<SpaceRowDto>).items.map((s) => s.code);
    expect(await page("q=FINAN")).toEqual(["finance"]);
    expect(await page("sort=-name")).toEqual(["sales", "finance"]);
  });
});

describe("management session after the write lock", () => {
  async function pendingRename(token: string, interrupt: () => Promise<unknown>) {
    const holder = await holdTx((tx) => tx.select().from(spaces).where(eq(spaces.id, A)).for("update"));
    try {
      const patch = call("PATCH", `/v1/spaces/${A}`, { token, body: { name: "Renamed" } });
      expect(await lockWaiters(1, "%spaces%for update%")).toBe(true);
      await interrupt();
      await holder.commit();
      const result = await patch;
      expect(await db.select({ name: spaces.name }).from(spaces).where(eq(spaces.id, A))).toEqual([{ name: "Finance" }]);
      expect(await db.$count(activity, eq(activity.action, "space.update"))).toBe(0);
      return [result.status, await code(result)];
    } finally {
      await holder.rollback();
    }
  }

  it("an administrative password reset ends a global manager's waiting PATCH", async () => {
    const actor = await idOf("platform"), admin = await signIn("superadmin");
    expect(await pendingRename(sa, async () => {
      expect((await call("POST", `/v1/users/${actor}/reset-password`, { token: admin })).status).toBe(200);
    })).toEqual([401, "unauthenticated"]);
  });

  it("deactivation ends a local manager's waiting PATCH", async () => {
    const actor = await idOf("viewer");
    await member(A, actor, "space_admin");
    await member(A, await idOf("google"), "space_admin");
    expect(await pendingRename(await signIn("viewer"), async () => {
      expect((await call("POST", `/v1/users/${actor}/status`, { token: sa, body: { active: false } })).status).toBe(200);
    })).toEqual([401, "unauthenticated"]);
  });

  it("a live session requiring a new password cannot rename the space", async () => {
    const id = await idOf("platform");
    expect(await pendingRename(sa, () => db.update(users).set({ mustChangePassword: true }).where(eq(users.id, id))))
      .toEqual([403, "password_change_required"]);
  });

  it("session expiry during the wait uses the time after acquiring the lock", async () => {
    const id = await idOf("platform");
    expect(await pendingRename(sa, () => db.update(sessions).set({ expiresAt: sql`statement_timestamp()` }).where(eq(sessions.userId, id))))
      .toEqual([401, "unauthenticated"]);
  });

  it("membership assignment and bulk activation acquire both accounts in user-ID order", async () => {
    const actor = await idOf("platform"), admin = await signIn("superadmin");
    const target = "00000000-0000-4000-8000-000000000abc";
    expect(target < actor).toBe(true);
    await db.insert(users).values({ id: target, username: "first", name: "First", email: "first@example.com", isActive: false });
    await member(A, await idOf("google"), "space_admin");
    const holder = await holdTx(tx => tx.select({ id: users.id }).from(users).where(eq(users.id, target)).for("update"));
    try {
      const assigning = put(A, target.toUpperCase(), { roles: ["viewer"] }, sa);
      expect(await lockWaiters(1, "%")).toBe(true);
      // The later actor must still be available to a writer while membership waits on the first target.
      const available = await db.transaction(tx => tx.select({ id: users.id }).from(users).where(eq(users.id, actor)).for("update", { skipLocked: true }));
      const activating = call("POST", "/v1/users/bulk", { token: admin, body: { action: "activate", ids: [actor, target] } });
      expect(await lockWaiters(2, "%")).toBe(true);
      await holder.commit();
      const [assigned, activated] = await Promise.all([assigning, activating]);
      expect([assigned.status, activated.status]).toEqual([200, 200]);
      expect(await rolesIn(A, target)).toEqual(["viewer"]);
      expect(await db.select({ active: users.isActive }).from(users).where(eq(users.id, target))).toEqual([{ active: true }]);
      expect(available).toEqual([{ id: actor }]);
    } finally {
      await holder.rollback();
    }
  });

  it("membership editing requires the original session even while another session of that manager stays live", async () => {
    const actor = await idOf("viewer"), target = await idOf("google");
    await member(A, actor, "space_admin");
    const token = await signIn("viewer"), other = await signIn("viewer");
    const holder = await holdTx((tx) => xactLock(tx, "spaceAdmins"));
    try {
      const writing = put(A, target, { roles: ["maker"] }, token);
      expect(await lockWaiters(1, "%pg_advisory_xact_lock%")).toBe(true);
      expect((await call("POST", "/v1/auth/logout", { token })).status).toBe(200);
      await holder.commit();
      const result = await writing;
      expect(result.status).toBe(401);
      expect(await code(result)).toBe("unauthenticated");
      expect((await get("/v1/auth/context", other)).status).toBe(200);
      expect(await rolesIn(A, target)).toEqual([]);
      expect(await db.$count(activity, eq(activity.action, "space.member_set"))).toBe(0);
    } finally {
      await holder.rollback();
    }
  });
});

describe("POST /v1/spaces and PATCH /v1/spaces/:spaceId", () => {
  it("POST /v1/spaces without space.manage is 403 before the body is read", async () => {
    const viewer = await signIn("viewer");
    const r = await call("POST", "/v1/spaces", { token: viewer, body: "{oops" });
    expect([r.status, await code(r)]).toEqual([403, "forbidden"]);
    expect((await call("POST", "/v1/spaces", { body: { code: "legal", name: "Legal" } })).status).toBe(401);
    expect(await db.$count(spaces)).toBe(2);
  });

  it("creates with 201 and an entry; a bad body is 400; a duplicate code in any case is 409", async () => {
    const r = await call("POST", "/v1/spaces", { token: sa, body: { code: "legal", name: "Legal" } });
    expect(r.status).toBe(201);
    const s = (await r.json()) as { id: string; code: string; status: string };
    expect(s).toMatchObject({ code: "legal", status: "active" });
    for (const body of [{ code: "f", name: "x" }, { code: "has space", name: "x" }, { code: "ok", name: "" }, { code: "x".repeat(33), name: "x" }]) {
      expect((await call("POST", "/v1/spaces", { token: sa, body })).status).toBe(400);
    }
    const dup = await call("POST", "/v1/spaces", { token: sa, body: { code: "FINANCE", name: "Other" } });
    expect([dup.status, await code(dup)]).toEqual([409, "duplicate"]);
    expect(await acts()).toMatchObject([
      { action: "space.create", targetId: s.id, before: null, after: { code: "legal" } },
      { action: "space.member_set", targetId: s.id, after: { user: { id: await idOf("platform") }, roles: ["space_admin"], roleNames: ["Space admin"] } },
    ]);
  });

  it("PATCH: space_admin or space.manage; changed fields only in the entry; nothing to change = no entry", async () => {
    const viewer = await idOf("viewer");
    await member(A, viewer, "viewer");
    const t = await signIn("viewer");
    expect((await call("PATCH", `/v1/spaces/${A}`, { token: t, body: { name: "X" } })).status).toBe(403);
    await member(A, viewer, "space_admin");
    const r = await call("PATCH", `/v1/spaces/${A}`, { token: t, body: { name: "Finance Ops", status: "active" } });
    expect(r.status).toBe(200);
    expect(await call("PATCH", `/v1/spaces/${A}`, { token: sa, body: { name: "Finance Ops" } }).then((x) => x.status)).toBe(200);
    expect((await call("PATCH", `/v1/spaces/${A}`, { token: sa, body: { color: "red" } })).status).toBe(400);
    expect((await call("PATCH", `/v1/spaces/${Bun.randomUUIDv7()}`, { token: sa, body: { name: "X" } })).status).toBe(404);
    expect(await acts()).toEqual([{ action: "space.update", targetType: "space", targetId: A, before: { name: "Finance" }, after: { name: "Finance Ops" } }]);
  });
});

describe("members", () => {
  it("a viewer of space A gets 403 on PUT member in space A; a space_admin gets 200 and an activity entry space.member_set", async () => {
    const [viewer, google, apple] = [await idOf("viewer"), await idOf("google"), await idOf("apple")];
    await member(A, viewer, "viewer");
    await member(A, google, ...SPACE_ROLES);
    const r403 = await put(A, apple, { roles: ["maker"] }, await signIn("viewer"));
    expect([r403.status, await code(r403)]).toEqual([403, "forbidden"]);
    expect(await rolesIn(A, apple)).toEqual([]);

    const g = await signIn("google");
    const r = await put(A, apple, { roles: ["maker", "viewer"] }, g);
    expect(r.status).toBe(200);
    expect((await r.json()) as SpaceMemberDto).toMatchObject({ userId: apple, roles: ["maker", "viewer"] });
    expect((await put(A, apple, { roles: ["checker"] }, g)).status).toBe(200); // replaces the set
    expect(await rolesIn(A, apple)).toEqual(["checker"]);
    expect((await put(A, apple, { roles: ["checker"] }, g)).status).toBe(200); // same set: no entry
    expect(await acts()).toEqual([
      { action: "space.member_set", targetType: "space", targetId: A, before: { user: { id: apple, name: "Apple User" }, roles: [], roleNames: [] }, after: { user: { id: apple, name: "Apple User" }, roles: ["maker", "viewer"], roleNames: ["Space maker", "Space viewer"] } },
      { action: "space.member_set", targetType: "space", targetId: A, before: { user: { id: apple, name: "Apple User" }, roles: ["maker", "viewer"], roleNames: ["Space maker", "Space viewer"] }, after: { user: { id: apple, name: "Apple User" }, roles: ["checker"], roleNames: ["Space checker"] } },
    ]);
    // a space_admin of A is nobody in B
    expect((await put(B, apple, { roles: ["viewer"] }, g)).status).toBe(403);
  });

  it("the body is 400 after the guard and before the 404: empty, repeated, unknown or more roles than there are", async () => {
    const apple = await idOf("apple");
    expect((await put(A, apple, { roles: ["what"] }, await signIn("viewer"))).status).toBe(403);
    for (const roles of [[], ["viewer", "viewer"], ["admin"], [...SPACE_ROLES, "viewer"]]) expect((await put(A, apple, { roles }, sa)).status).toBe(400);
    expect((await put(A, Bun.randomUUIDv7(), { roles: ["viewer"] }, sa)).status).toBe(404);
    expect((await put(A, "nope", { roles: ["viewer"] }, sa)).status).toBe(404);
    expect((await put(Bun.randomUUIDv7(), apple, { roles: ["viewer"] }, sa)).status).toBe(404); // space.manage, no such space
    expect((await put(A, apple, { roles: [...SPACE_ROLES] }, sa)).status).toBe(200);
  });

  it("GET members: any role in the space or space.manage; paged with each user's roles", async () => {
    const [viewer, apple] = [await idOf("viewer"), await idOf("apple")];
    await member(A, viewer, "viewer");
    await member(A, apple, "maker", "space_admin");
    const page = (await (await get(`/v1/spaces/${A}/members`, await signIn("viewer"))).json()) as Page<SpaceMemberDto>;
    expect(page.items.map((m) => [m.name, m.roles])).toEqual([["Apple User", ["space_admin", "maker"]], ["Viewer User", ["viewer"]]]);
    expect(page.total).toBe(2);
    expect((await get(`/v1/spaces/${B}/members`, await signIn("viewer"))).status).toBe(403);
    expect((await get(`/v1/spaces/${B}/members`, sa)).status).toBe(200);
    expect((await get(`/v1/spaces/${Bun.randomUUIDv7()}/members`, sa)).status).toBe(404);
  });

  it("a user removed from space A gets 403 on the next request to /v1/spaces/A/members", async () => {
    const viewer = await idOf("viewer");
    await member(A, viewer, "viewer");
    const t = await signIn("viewer");
    expect((await get(`/v1/spaces/${A}/members`, t)).status).toBe(200);
    const r = await del(A, viewer, sa);
    expect(r.status).toBe(200);
    expect((await get(`/v1/spaces/${A}/members`, t)).status).toBe(403);
    expect(await acts()).toEqual([{ action: "space.member_remove", targetType: "space", targetId: A, before: { user: { id: viewer, name: "Viewer User" }, roles: ["viewer"], roleNames: ["Space viewer"] }, after: null }]);
    expect((await del(A, viewer, sa)).status).toBe(404); // no longer a member
  });

  it("a non-UUID spaceId is 404 without a query", async () => {
    // a uuid comparison with "abc" would fail in PostgreSQL (500); 404 for a signed-in non-member means no lookup ran
    const t = await signIn("viewer");
    for (const r of [await get("/v1/spaces/abc/members", t), await put("abc", await idOf("apple"), { roles: ["viewer"] }, t), await del("1", await idOf("apple"), t)]) {
      expect([r.status, await code(r)]).toEqual([404, "not_found"]);
    }
    expect((await get("/v1/spaces/abc/members")).status).toBe(401);
  });

  it("removing the last space_admin is 409 last_space_admin; two concurrent removals of the last two admins leave one", async () => {
    const [viewer, google] = [await idOf("viewer"), await idOf("google")];
    await member(A, viewer, "space_admin", "maker");
    const r = await del(A, viewer, sa);
    expect([r.status, await code(r)]).toEqual([409, "last_space_admin"]);
    const r2 = await put(A, viewer, { roles: ["maker"] }, sa); // dropping the role is a removal too
    expect([r2.status, await code(r2)]).toEqual([409, "last_space_admin"]);
    expect(await rolesIn(A, viewer)).toEqual(["maker", "space_admin"]);

    // two space.manage holders remove the last two admins at once: a held lock lets both pass the guard first
    await member(A, google, "space_admin");
    const holder = await holdTx((tx) => xactLock(tx, "spaceAdmins"));
    let rs: Response[];
    let waited = false;
    try {
      const both = Promise.all([del(A, viewer, sa), del(A, google, await signIn("admin"))]);
      waited = await lockWaiters(2, "%pg_advisory_xact_lock%");
      await holder.commit();
      rs = await both;
    } finally {
      await holder.rollback();
    }
    expect(waited).toBe(true);
    expect(rs.map((x) => x.status).sort()).toEqual([200, 409]);
    expect(await admins(A)).toBe(1);
    expect(await code(rs.find((x) => x.status === 409)!)).toBe("last_space_admin");
  });

  it("two space_admins removing each other at once: the second actor is no longer an admin (403), one stays", async () => {
    const [viewer, google] = [await idOf("viewer"), await idOf("google")];
    await member(A, viewer, "space_admin");
    await member(A, google, "space_admin");
    const [tv, tg] = [await signIn("viewer"), await signIn("google")];
    const holder = await holdTx((tx) => xactLock(tx, "spaceAdmins"));
    let rs: Response[];
    try {
      const both = Promise.all([del(A, google, tv), del(A, viewer, tg)]);
      await lockWaiters(2, "%pg_advisory_xact_lock%");
      await holder.commit();
      rs = await both;
    } finally {
      await holder.rollback();
    }
    expect(rs.map((x) => x.status).sort()).toEqual([200, 403]);
    expect(await admins(A)).toBe(1);
  });

  it("space.manage without membership can manage members but GET /v1/spaces lists the space without data access", async () => {
    const apple = await idOf("apple");
    expect((await put(A, apple, { roles: ["space_admin"] }, sa)).status).toBe(200);
    expect(await listCodes(sa)).toEqual([["finance", []], ["sales", []]]); // listed, no role in either
    // a space route that doesn't name `or` (every data route) is 403 for a platform admin without a role
    const state = { ran: false, ctx: null as unknown };
    const app = api().use(guard).get("/v1/spaces/:spaceId/data", ({ ctx }) => {
      state.ran = true;
      state.ctx = ctx;
      return { ok: true };
    }, { guard: { space: ANY_MEMBER } });
    const go = (token: string) => request(app, `/v1/spaces/${A}/data`, { headers: { "X-Internal-Token": process.env.INTERNAL_API_TOKEN!, Authorization: `Bearer ${token}` } });
    const r = await go(sa);
    expect([r.status, await code(r)]).toEqual([403, "forbidden"]);
    expect(state.ran).toBe(false);
    expect((await go(await signIn("apple"))).status).toBe(200);
    expect(state.ctx).toMatchObject({ user: { id: apple }, space: { id: A, roles: ["space_admin"] } });
  });
});


describe("space detail, member status, candidates", () => {
  it("GET /v1/spaces/:spaceId gives a member the space and their roles; a non-member 403; non-UUID 404", async () => {
    await member(A, await idOf("viewer"), "viewer", "maker");
    const t = await signIn("viewer");
    const r = await get(`/v1/spaces/${A}`, t);
    expect(r.status).toBe(200);
    expect((await r.json()) as SpaceRowDto).toMatchObject({ id: A, code: "finance", name: "Finance", status: "active", roles: ["maker", "viewer"] });
    expect(await code(await get(`/v1/spaces/${B}`, t))).toBe("forbidden");
    expect(((await (await get(`/v1/spaces/${B}`, sa)).json()) as SpaceRowDto)).toMatchObject({ id: B, roles: [] }); // space.manage
    for (const r of [await get("/v1/spaces/abc", t), await get(`/v1/spaces/${Bun.randomUUIDv7()}`, sa)]) expect([r.status, await code(r)]).toEqual([404, "not_found"]);
    expect((await get(`/v1/spaces/${A}`)).status).toBe(401);
  });

  it("space.view without a role in the space reads the space and its members; candidates, PUT and DELETE stay 403", async () => {
    const [google, viewer] = [await idOf("google"), await idOf("viewer")];
    const roleId = Bun.randomUUIDv7();
    await db.insert(roles).values({ id: roleId, key: roleId, name: "Space reader" });
    await db.insert(rolePermissions).values({ roleId, permission: "space.view" });
    await db.insert(userRoles).values({ userId: google, roleId });
    await member(A, viewer, "space_admin");
    const t = await signIn("google");
    expect(((await (await get(`/v1/spaces/${A}`, t)).json()) as SpaceRowDto)).toMatchObject({ id: A, roles: [] });
    expect(((await (await get(`/v1/spaces/${A}/members`, t)).json()) as Page<SpaceMemberDto>).items.map((m) => [m.name, m.roles])).toEqual([["Viewer User", ["space_admin"]]]);
    for (const r of [await get(`/v1/spaces/${A}/candidates`, t), await put(A, viewer, { roles: ["viewer"] }, t), await del(A, viewer, t),
      await call("PATCH", `/v1/spaces/${A}`, { token: t, body: { name: "X" } })]) expect([r.status, await code(r)]).toEqual([403, "forbidden"]);
    expect(await rolesIn(A, viewer)).toEqual(["space_admin"]);
    // without space.view and without a role in the space: still 403
    expect(await code(await get(`/v1/spaces/${A}/members`, await signIn("apple")))).toBe("forbidden");
  });

  it("members carry active and lastSignInAt (null before any sign-in, the user's last_login_at after)", async () => {
    const [viewer, apple] = [await idOf("viewer"), await idOf("apple")];
    await member(A, viewer, "viewer");
    await member(A, apple, "space_admin");
    await db.update(users).set({ isActive: false, lastLoginAt: null }).where(eq(users.id, viewer));
    await db.update(users).set({ lastLoginAt: null }).where(eq(users.id, apple));
    const page = async () => ((await (await get(`/v1/spaces/${A}/members`, sa)).json()) as Page<SpaceMemberDto>).items.map((m) => [m.name, m.active, m.lastSignInAt]);
    expect(await page()).toEqual([["Apple User", true, null], ["Viewer User", false, null]]);
    await db.update(users).set({ lastLoginAt: new Date("2026-01-02T08:00:00.000Z") }).where(eq(users.id, apple));
    expect(await page()).toEqual([["Apple User", true, "2026-01-02T08:00:00.000Z"], ["Viewer User", false, null]]);
    const set = (await (await put(A, viewer, { roles: ["maker"] }, sa)).json()) as SpaceMemberDto;
    expect(set).toEqual({ userId: viewer, name: "Viewer User", username: "viewer", roles: ["maker"], roleNames: ["Space maker"], active: false, lastSignInAt: null });
  });

  it("candidates: space_admin sees app users with member flags; maker 403; q matches name and username", async () => {
    const [viewer, apple] = [await idOf("viewer"), await idOf("apple")];
    await member(A, apple, "space_admin");
    await member(A, viewer, "maker");
    const t = await signIn("apple");
    const cands = async (qs: string, token = t) => (await (await get(`/v1/spaces/${A}/candidates?${qs}`, token)).json()) as Page<SpaceCandidateDto>;
    const all = await cands("pageSize=100");
    expect(all.total).toBe(await db.$count(users));
    expect((await cands("q=user")).items.map((c) => [c.name, c.member])).toEqual([
      ["Admin User", false], ["Apple User", true], ["Directory User", false], ["Google User", false], ["Inactive User", false], ["Viewer User", true],
    ]);
    expect((await cands("q=APPLE")).items).toEqual([{ userId: apple, name: "Apple User", username: "apple", active: true, member: true }]);
    expect((await cands("q=ldap")).items).toEqual([{ userId: await idOf("ldap"), name: "Directory User", username: "ldap", active: true, member: false }]); // username only
    expect((await cands("q=inactive%20user")).items.map((c) => [c.username, c.active])).toEqual([["inactive", false]]);
    expect((await cands("q=%25")).total).toBe(0); // % is literal
    expect(await code(await get(`/v1/spaces/${A}/candidates`, await signIn("viewer")))).toBe("forbidden");
    expect((await get(`/v1/spaces/${A}/candidates`, sa)).status).toBe(200);
    expect((await get(`/v1/spaces/${Bun.randomUUIDv7()}/candidates`, sa)).status).toBe(404);
    expect((await get(`/v1/spaces/${A}/candidates?sort=email`, t)).status).toBe(400);
  });

  it("an inactive second space_admin does not count: removing the last active one is 409", async () => {
    const [viewer, google] = [await idOf("viewer"), await idOf("google")];
    await member(A, viewer, "space_admin");
    await member(A, google, "space_admin");
    await db.update(users).set({ isActive: false }).where(eq(users.id, google));
    const r = await del(A, viewer, sa);
    expect([r.status, await code(r)]).toEqual([409, "last_space_admin"]);
    const r2 = await put(A, viewer, { roles: ["viewer"] }, sa);
    expect([r2.status, await code(r2)]).toEqual([409, "last_space_admin"]);
    expect(await rolesIn(A, viewer)).toEqual(["space_admin"]);
    await db.update(users).set({ isActive: true }).where(eq(users.id, google));
    expect((await del(A, viewer, sa)).status).toBe(200);
    expect(await acts()).toHaveLength(1);
  });

  it("an inactive space_admin with no active admin beside them can be removed or demoted", async () => {
    const [viewer, google] = [await idOf("viewer"), await idOf("google")];
    await member(A, viewer, "space_admin", "maker");
    await member(B, google, "space_admin");
    await db.update(users).set({ isActive: false }).where(inArray(users.id, [viewer, google]));
    expect((await put(A, viewer, { roles: ["maker"] }, sa)).status).toBe(200);
    expect(await rolesIn(A, viewer)).toEqual(["maker"]);
    expect((await del(B, google, sa)).status).toBe(200);
    expect(await rolesIn(B, google)).toEqual([]);
  });
});

describe("GET /v1/users/:id/spaces", () => {
  const spacesOf = (userId: string, token?: string, qs = "") => get(`/v1/users/${userId}/spaces${qs}`, token);
  const rows = async (r: Response) => ((await r.json()) as Page<UserSpaceDto>).items.map((s) => [s.code, s.name, s.status, s.roles]);

  it("space.view lists the user's spaces with their roles there, name A–Z or by sort; a user in no space gets an empty page", async () => {
    const [viewer, google] = [await idOf("viewer"), await idOf("google")];
    await member(A, viewer, "viewer", "maker");
    await member(B, viewer, "checker");
    const admin = await signIn("admin"); // space.view, no role in either space
    const r = await spacesOf(viewer, admin);
    expect(r.status).toBe(200);
    expect(((await r.clone().json()) as Page<UserSpaceDto>).total).toBe(2);
    expect(await rows(r)).toEqual([["finance", "Finance", "active", ["maker", "viewer"]], ["sales", "Sales", "active", ["checker"]]]);
    expect(((await (await spacesOf(viewer, sa)).json()) as Page<UserSpaceDto>).items[1]).toEqual({ spaceId: B, code: "sales", name: "Sales", status: "active", roles: ["checker"], roleNames: ["Space checker"] });
    expect(await rows(await spacesOf(viewer, sa, "?sort=-name"))).toEqual([["sales", "Sales", "active", ["checker"]], ["finance", "Finance", "active", ["maker", "viewer"]]]);
    const none = (await (await spacesOf(google, sa)).json()) as Page<UserSpaceDto>;
    expect([none.items, none.total]).toEqual([[], 0]);
  });

  it("without space.view 403 (even for the user's own spaces); signed out 401; a bad query 400 before the guard; a non-UUID or unknown user 404", async () => {
    const viewer = await idOf("viewer");
    await member(A, viewer, "space_admin");
    const t = await signIn("viewer");
    const r = await spacesOf(viewer, t);
    expect([r.status, await code(r)]).toEqual([403, "forbidden"]);
    expect((await spacesOf(viewer)).status).toBe(401);
    for (const qs of ["?sort=code", "?pageSize=10", "?page=1001"]) expect((await spacesOf(viewer, undefined, qs)).status).toBe(400);
    for (const bad of [await spacesOf("abc", sa), await spacesOf(Bun.randomUUIDv7(), sa)]) expect([bad.status, await code(bad)]).toEqual([404, "not_found"]);
  });
});

/** A data route (no `or`): a GET and a POST that note whether they ran. */
const dataRoutes = () => {
  const ran: string[] = [];
  const app = api().use(guard)
    .get("/v1/spaces/:spaceId/data", () => (ran.push("GET"), { ok: true }), { guard: { space: ANY_MEMBER } })
    .post("/v1/spaces/:spaceId/data", () => (ran.push("POST"), { ok: true }), { guard: { space: SPACE_ACTION.manageMembers } });
  const go = (method: string, token: string, s = A) =>
    request(app, `/v1/spaces/${s}/data`, { method, headers: { "X-Internal-Token": process.env.INTERNAL_API_TOKEN!, Authorization: `Bearer ${token}` } });
  return { ran, go };
};

describe("the space guard: roles without a row lock, archived spaces", () => {
  it("the guard reads the caller's roles without locking them: a member row locked by a change does not hold up a request", async () => {
    const viewer = await idOf("viewer");
    await member(A, viewer, "viewer");
    const t = await signIn("viewer");
    const holder = await holdTx((tx) => tx.select().from(spaceMembers).where(eq(spaceMembers.userId, viewer)).for("update"));
    let answer: string;
    try {
      answer = await Promise.race([get(`/v1/spaces/${A}`, t).then((r) => `status ${r.status}`), Bun.sleep(1000).then(() => "still waiting")]);
    } finally {
      await holder.rollback();
    }
    expect(answer).toBe("status 200");
  });

  it("an archived space: a data change is 409 space_archived before the handler; reads, management routes and unarchiving still work", async () => {
    const viewer = await idOf("viewer");
    await member(A, viewer, "maker", "space_admin", "viewer");
    const t = await signIn("viewer");
    const { ran, go } = dataRoutes();
    expect((await go("POST", t)).status).toBe(200);
    await db.update(spaces).set({ status: "archived" }).where(eq(spaces.id, A));
    const r = await go("POST", t);
    expect([r.status, await code(r)]).toEqual([409, "space_archived"]);
    expect((await go("GET", t)).status).toBe(200);
    expect(ran).toEqual(["POST", "GET"]);
    // a non-member learns nothing about the space: 403 as before, not 409
    const other = await go("POST", await signIn("apple"));
    expect([other.status, await code(other)]).toEqual([403, "forbidden"]);
    // management routes (they name `or` and touch no data) still work, so the space can be set straight and reopened
    expect((await put(A, await idOf("google"), { roles: ["viewer"] }, t)).status).toBe(200);
    expect((await call("PATCH", `/v1/spaces/${A}`, { token: t, body: { status: "active" } })).status).toBe(200);
    expect((await go("POST", t)).status).toBe(200);
  });
});

describe("a Superadmin (does everything, opens everything)", () => {
  it("lists every space with every role, opens one's data without being a member; a space that doesn't exist is 403", async () => {
    const su = await signIn("superadmin");
    const unlocked = await db.select({ key: roles.key }).from(roles).where(eq(roles.locked, false));
    const keys = [...SPACE_ROLES, ...unlocked.map((r) => r.key).filter((key) => !(SPACE_ROLES as readonly string[]).includes(key)).sort()];
    expect(await listCodes(su)).toEqual([["finance", keys], ["sales", keys]]);
    expect(((await (await get(`/v1/spaces/${A}`, su)).json()) as SpaceRowDto).roles).toEqual(keys);
    const { ran, go } = dataRoutes();
    expect((await go("GET", su)).status).toBe(200);
    expect((await go("POST", su)).status).toBe(200);
    expect(ran).toEqual(["GET", "POST"]);
    expect((await go("GET", su, Bun.randomUUIDv7())).status).toBe(403);
  });
});
