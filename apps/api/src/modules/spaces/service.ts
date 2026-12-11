// Spaces: the space scope of a transaction (row level security), a user's roles in a space, and the logic of
// /v1/spaces*: 404 → rules → change → activity entry, in one transaction per change.
import type { Page } from "@starterkit/shared/contracts/common";
import type {
  CreateSpaceBody, SetSpaceMemberBody, SpaceCandidateDto, SpaceCandidateListQuery, SpaceDto, SpaceListQuery, SpaceMemberDto, SpaceMemberListQuery,
  SpaceRowDto, SpaceStatus, UpdateSpaceBody, UserSpaceDto, UserSpaceListQuery,
} from "@starterkit/shared/contracts/spaces";
import { SPACE_ACTION } from "@starterkit/shared/spaces";
import { isSuperadmin } from "@starterkit/shared/permissions";
import { and, eq, exists, ilike, inArray, ne, or, sql } from "drizzle-orm";
import { db, type InTx, type Tx } from "../../kernel/db";
import { ApiError, isUniqueViolation, notFound } from "../../kernel/errors";
import { xactLock } from "../../kernel/locks";
import { likeEscape, one, pageQuery, sortSql } from "../../kernel/pagination";
import { isUuid } from "../../kernel/parse";
import { recordActivity } from "../audit";
import { actorPermissions, type Ctx, requireMutationSession } from "../auth";
import { inCatalogOrder, roles as roleTable } from "../rbac";
import { users } from "../users";
import { fullSpaceAccess, orderedKeys, spaceAccessById, spaceAccessOf } from "./access";
import { isSpaceRole } from "./rules";
import { spaceMembers, spaces } from "./schema";

/**
 * Runs `fn` in a transaction on `on` that sees only rows of `spaceIds` in tables whose policy is
 * `space_visible(space_id)` (drizzle/0007_space_rls.sql). `userId` null (a job) sets app.user_id to ''.
 * A job handler passes `workerDb` (kernel/worker-db.ts) as `on`; this module never imports it, so the API process
 * never opens the worker pool. The settings are transaction-local: once it ends, the pooled connection is back to ''
 * and sees nothing. Ids must be UUIDs: they travel comma-joined, so a comma in one would add a space.
 */
export function withSpace<T>(scope: { spaceIds: string[]; userId: string | null }, fn: (tx: InTx) => Promise<T>, on: Tx = db): Promise<T> {
  if (!scope.spaceIds.every(isUuid) || (scope.userId !== null && !isUuid(scope.userId))) {
    return Promise.reject(new Error("withSpace: space and user ids must be UUIDs"));
  }
  return on.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.space_ids', ${scope.spaceIds.join(",")}, true), set_config('app.user_id', ${scope.userId ?? ""}, true)`);
    return fn(tx);
  });
}

/**
 * Current membership keys, with the legacy presets first. Member changes read these after the space-admin lock.
 */
export async function spaceRolesOf(tx: Tx, userId: string, spaceId: string): Promise<string[]> {
  const rows = await tx.select({ role: spaceMembers.role }).from(spaceMembers)
    .where(and(eq(spaceMembers.spaceId, spaceId), eq(spaceMembers.userId, userId)));
  return orderedKeys(rows.map((r) => r.role));
}

/**
 * The spaces `user` may open and their roles in each (a Superadmin: every space, every role). For a scope that spans
 * spaces (the approvals inbox): withSpace with its keys.
 */
export async function memberships(tx: Tx, user: { id: string; roles: readonly string[] }): Promise<Map<string, string[]>> {
  if (isSuperadmin(user.roles)) {
    const [all, access] = await Promise.all([tx.select({ id: spaces.id }).from(spaces), fullSpaceAccess(tx)]);
    return new Map(all.map((s) => [s.id, access.roles]));
  }
  const rows = await tx.select({ spaceId: spaceMembers.spaceId, role: spaceMembers.role }).from(spaceMembers).where(eq(spaceMembers.userId, user.id));
  const out = new Map<string, string[]>();
  for (const r of rows) out.set(r.spaceId, [...(out.get(r.spaceId) ?? []), r.role]);
  return out;
}

/** Space `spaceId` is archived (false for no such space: the guard has answered 403 for it already). */
export async function isSpaceArchived(tx: Tx, spaceId: string): Promise<boolean> {
  const [r] = await tx.select({ status: spaces.status }).from(spaces).where(eq(spaces.id, spaceId));
  return r?.status === "archived";
}

const NOW = sql`now()`;
const DUPLICATE = () => new ApiError("duplicate", "Another space already has this code. Use a different one.");

type Row = typeof spaces.$inferSelect;
const dto = (r: Row): SpaceDto => ({
  id: r.id, code: r.code, name: r.name, status: r.status as SpaceStatus, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
});
/** Pair stable keys with current display names, loading only the roles used on the requested page. */
async function roleNames(tx: Tx, keys: string[]): Promise<Map<string, string>> {
  if (!keys.length) return new Map();
  const rows = await tx.select({ key: roleTable.key, name: roleTable.name }).from(roleTable).where(inArray(roleTable.key, [...new Set(keys)]));
  return new Map(rows.map(({ key, name }) => [key, name]));
}

function roleFields(keys: string[], names: ReadonlyMap<string, string>) {
  const roles = orderedKeys(keys);
  return { roles, roleNames: roles.map((key) => names.get(key) ?? key) };
}

async function namedPage<T extends { roles: string[] }>(page: Page<T>): Promise<Page<T & { roleNames: string[] }>> {
  const names = await roleNames(db, page.items.flatMap((row) => row.roles));
  return { ...page, items: page.items.map((row) => ({ ...row, ...roleFields(row.roles, names) })) };
}

/** The caller's memberships, or all metadata for a global viewer. Only memberships confer space actions. */
export async function spacePage(ctx: Ctx, q: SpaceListQuery): Promise<Page<SpaceRowDto>> {
  const all = isSuperadmin(ctx.user.roles);
  const mine = db.select(one).from(spaceMembers).where(and(eq(spaceMembers.userId, ctx.user.id), eq(spaceMembers.spaceId, spaces.id)));
  const like = q.q?.trim() ? `%${likeEscape(q.q.trim())}%` : null;
  const where = and(
    like ? or(ilike(spaces.code, like), ilike(spaces.name, like)) : undefined,
    all || ctx.perms.has("space.view") ? undefined : exists(mine),
  );
  const page = await pageQuery({
    rows: db.select().from(spaces).where(where).$dynamic(),
    count: db.select(one).from(spaces).where(where).$dynamic(),
    orderBy: sortSql(q.sort, { name: sql`lower(${spaces.name})`, createdAt: spaces.createdAt }, "name", spaces.id),
    query: q,
    map: dto,
  });
  const ids = page.items.map((s) => s.id);
  const full = all ? await fullSpaceAccess(db) : undefined;
  const member = full ? undefined : await spaceAccessById(db, ctx.user.id, ids);
  return namedPage({ ...page, items: page.items.map((row) => {
    const access = full ?? member?.get(row.id);
    return { ...row, roles: access?.roles ?? [], can: ctx.user.mustChangePassword ? [] : inCatalogOrder([...(access?.can ?? [])]) };
  }) });
}

/** New space without members; the code is unique ignoring letter case. */
export async function createSpace(ctx: Ctx, b: CreateSpaceBody): Promise<SpaceDto> {
  return db.transaction(async (tx) => {
    let row: Row;
    try {
      [row] = await tx.insert(spaces).values({ id: Bun.randomUUIDv7(), code: b.code, name: b.name }).returning() as [Row];
    } catch (e) {
      throw isUniqueViolation(e) ? DUPLICATE() : e; // the only unique key a new id can hit is lower(code)
    }
    const s = dto(row);
    await recordActivity(tx, ctx, { action: "space.create", target: { type: "space", id: s.id, label: s.name }, after: s });
    return s;
  });
}

/** Space `id`, row-locked when `forUpdate`; 404 when missing. */
async function spaceRow(tx: Tx, id: string, forUpdate = false): Promise<Row> {
  const q = tx.select().from(spaces).where(eq(spaces.id, id));
  const [r] = forUpdate ? await q.for("update") : await q;
  if (!r) throw notFound("space");
  return r;
}

/** Recheck metadata authority inside the change, after acquiring its lock. */
async function requireManagement(tx: InTx, ctx: Ctx, spaceId: string): Promise<void> {
  const userId = ctx.user.id;
  await requireMutationSession(tx, userId, ctx.sid);
  if ((await actorPermissions(tx, userId)).has("space.manage")) return;
  if (!(await spaceAccessOf(tx, userId, spaceId)).can.has(SPACE_ACTION.manageMembers)) throw new ApiError("forbidden");
}

/** Changes the fields sent; one `space.update` entry with the changed fields only. Nothing to change → the space, no entry. */
export async function updateSpace(ctx: Ctx, id: string, b: UpdateSpaceBody): Promise<SpaceDto> {
  return db.transaction(async (tx) => {
    const cur = dto(await spaceRow(tx, id, true));
    await requireManagement(tx, ctx, id);
    const keys = (["name", "status"] as const).filter((k) => b[k] !== undefined && b[k] !== cur[k]);
    if (!keys.length) return cur;
    const pick = (o: Pick<SpaceDto, "name" | "status">) => Object.fromEntries(keys.map((k) => [k, o[k]]));
    const after = pick({ name: b.name ?? cur.name, status: b.status ?? cur.status });
    const [row] = await tx.update(spaces).set({ ...after, updatedAt: NOW }).where(eq(spaces.id, id)).returning() as [Row];
    const s = dto(row);
    await recordActivity(tx, ctx, { action: "space.update", target: { type: "space", id, label: s.name }, before: pick(cur), after });
    return s;
  });
}

/** Space `spaceId` exists (any status). */
export async function spaceExists(tx: Tx, spaceId: string): Promise<boolean> {
  return (await tx.select({ id: spaces.id }).from(spaces).where(eq(spaces.id, spaceId)).limit(1)).length > 0;
}

/** Space `id` with the caller's roles in it (GET /v1/spaces/:spaceId; [] when let in through `space.manage`); 404 when missing. */
export async function spaceDetail(ctx: Ctx): Promise<SpaceRowDto> {
  const { id, roles, can } = ctx.space!;
  const [row, names] = await Promise.all([spaceRow(db, id), roleNames(db, roles)]);
  return { ...dto(row), ...roleFields(roles, names), can: inCatalogOrder([...can]) };
}

/** The member fields that come from the user's account, `lastSignInAt` = `last_login_at` (a function: `users` is another module's export). */
const memberUser = () => ({ userId: users.id, name: users.name, username: users.username, active: users.isActive, lastSignInAt: users.lastLoginAt });
const iso = (d: Date | null) => d?.toISOString() ?? null;

/** `q` (trimmed) as a name-or-username match. */
const nameOrUsername = (q: string | undefined) => {
  const like = q?.trim() ? `%${likeEscape(q.trim())}%` : null;
  return like ? or(ilike(users.name, like), ilike(users.username, like)) : undefined;
};

/** One page of a space's members (404 for no such space), each with every role they hold there; name A–Z. */
export async function memberPage(spaceId: string, q: SpaceMemberListQuery): Promise<Page<SpaceMemberDto>> {
  await spaceRow(db, spaceId);
  const where = and(eq(spaceMembers.spaceId, spaceId), nameOrUsername(q.q));
  return namedPage(await pageQuery({
    rows: db.select({ ...memberUser(), roles: sql<string[]>`array_agg(${spaceMembers.role})` })
      .from(spaceMembers).innerJoin(users, eq(users.id, spaceMembers.userId)).where(where).groupBy(users.id).$dynamic(),
    count: db.select(one).from(spaceMembers).innerJoin(users, eq(users.id, spaceMembers.userId)).where(where).groupBy(users.id).$dynamic(),
    orderBy: sortSql(q.sort, { name: sql`lower(${users.name})` }, "name", users.id),
    query: q,
    map: (r) => ({ ...r, lastSignInAt: iso(r.lastSignInAt) }),
  }));
}

/** One page of the app's users (404 for no such space), each marked `member` when they hold a role in the space; name A–Z. */
export async function candidatePage(spaceId: string, q: SpaceCandidateListQuery): Promise<Page<SpaceCandidateDto>> {
  await spaceRow(db, spaceId);
  const where = nameOrUsername(q.q);
  const member = exists(db.select(one).from(spaceMembers).where(and(eq(spaceMembers.spaceId, spaceId), eq(spaceMembers.userId, users.id))));
  return pageQuery({
    rows: db.select({ userId: users.id, name: users.name, username: users.username, active: users.isActive, member: sql<boolean>`${member}` })
      .from(users).where(where).$dynamic(),
    count: db.select(one).from(users).where(where).$dynamic(),
    orderBy: sortSql(q.sort, { name: sql`lower(${users.name})` }, "name", users.id),
    query: q,
    map: (r) => r,
  });
}

/** One page of the spaces `userId` is a member of (404 for no such user), each with every role they hold there; name A–Z. */
export async function userSpacePage(userId: string, q: UserSpaceListQuery): Promise<Page<UserSpaceDto>> {
  const [user] = await db.select({ id: users.id }).from(users).where(eq(users.id, userId));
  if (!user) throw notFound("user");
  const where = eq(spaceMembers.userId, userId);
  return namedPage(await pageQuery({
    rows: db.select({ spaceId: spaces.id, code: spaces.code, name: spaces.name, status: spaces.status, roles: sql<string[]>`array_agg(${spaceMembers.role})` })
      .from(spaceMembers).innerJoin(spaces, eq(spaces.id, spaceMembers.spaceId)).where(where).groupBy(spaces.id).$dynamic(),
    count: db.select(one).from(spaceMembers).innerJoin(spaces, eq(spaces.id, spaceMembers.spaceId)).where(where).groupBy(spaces.id).$dynamic(),
    orderBy: sortSql(q.sort, { name: sql`lower(${spaces.name})` }, "name", spaces.id),
    query: q,
    map: (r) => ({ ...r, status: r.status as SpaceStatus }),
  }));
}

/**
 * Takes the space-admin lock, then reads what the change depends on: the space (404), the user (404), the actor's
 * right to manage members (403, read now: the guard's read may be stale) and the user's current roles.
 */
async function memberChange(tx: InTx, ctx: Ctx, spaceId: string, userId: string) {
  await xactLock(tx, "spaceAdmins");
  const space = await spaceRow(tx, spaceId);
  // Bulk writes lock accounts in UUID order. Pin both before the actor's session:
  // an OAuth account switch locks the incoming account before ending the outgoing session.
  const accounts = await tx.select(memberUser()).from(users).where(inArray(users.id, [ctx.user.id, userId]))
    .orderBy(users.id).for("share");
  const user = accounts.find((account) => account.userId === userId.toLowerCase());
  if (!user) throw notFound("user");
  await requireManagement(tx, ctx, spaceId);
  const roles = await spaceRolesOf(tx, userId, spaceId);
  // Until delegation checks cover custom role keys, never remove one through a preset-only edit.
  if (!roles.every(isSpaceRole)) throw new ApiError("forbidden");
  return { space, user, roles };
}

/**
 * 409 when no other active user is a space_admin of the space (counted under the space-admin lock). Called for an active
 * target only: removing or demoting an inactive admin does not lower the active count.
 */
async function keepAnAdmin(tx: Tx, spaceId: string, userId: string): Promise<void> {
  const [other] = await tx.select(one).from(spaceMembers).innerJoin(users, eq(users.id, spaceMembers.userId))
    .where(and(eq(spaceMembers.spaceId, spaceId), eq(spaceMembers.role, "space_admin"), eq(users.isActive, true), ne(spaceMembers.userId, userId))).limit(1);
  if (!other) throw new ApiError("last_space_admin");
}

/**
 * 409 `last_space_admin`, naming the space (name and code), when deleting or deactivating every user of `userIds` would
 * leave a space with no active space_admin (users/service.ts: delete, deactivate, bulk). Takes the space-admin lock first; a caller that also locks
 * user rows takes this lock before them (a member change holds it while its foreign key check share-locks a user row).
 */
export async function assertNotLastSpaceAdmin(tx: Tx, userIds: string[]): Promise<void> {
  await xactLock(tx, "spaceAdmins");
  if (!userIds.length) return;
  const activeAdmin = and(eq(spaceMembers.role, "space_admin"), eq(users.isActive, true));
  // The spaces where one of them is an active admin, kept only when every active admin there is one of them.
  const [hit] = await tx.select({ spaceId: spaceMembers.spaceId }).from(spaceMembers).innerJoin(users, eq(users.id, spaceMembers.userId))
    .where(and(activeAdmin, inArray(spaceMembers.spaceId, tx.select({ id: spaceMembers.spaceId }).from(spaceMembers)
      .where(and(eq(spaceMembers.role, "space_admin"), inArray(spaceMembers.userId, userIds))))))
    .groupBy(spaceMembers.spaceId).having(sql`bool_and(${inArray(spaceMembers.userId, userIds)})`).limit(1);
  if (!hit) return;
  const [s] = await tx.select({ code: spaces.code, name: spaces.name }).from(spaces).where(eq(spaces.id, hit.spaceId));
  throw new ApiError("last_space_admin", `This user is the only active space admin of ${s!.name} (${s!.code}). Make another member a space admin first.`);
}

/** Replaces the user's role set in the space; one `space.member_set` entry. The same set → no entry. */
export async function setMember(ctx: Ctx, spaceId: string, userId: string, b: SetSpaceMemberBody): Promise<SpaceMemberDto> {
  return db.transaction(async (tx) => {
    const { space, user, roles: before } = await memberChange(tx, ctx, spaceId, userId);
    const fields = roleFields(b.roles, await roleNames(tx, b.roles));
    const { roles } = fields;
    const member = { ...user, lastSignInAt: iso(user.lastSignInAt), ...fields };
    if (roles.join() === before.join()) return member;
    if (user.active && before.includes("space_admin") && !roles.includes("space_admin")) await keepAnAdmin(tx, spaceId, userId);
    const of = and(eq(spaceMembers.spaceId, spaceId), eq(spaceMembers.userId, userId));
    await tx.delete(spaceMembers).where(of);
    await tx.insert(spaceMembers).values(roles.map((role) => ({ spaceId, userId, role })));
    const who = { id: userId, name: user.name };
    await recordActivity(tx, ctx, { action: "space.member_set", target: { type: "space", id: spaceId, label: space.name }, before: { user: who, roles: before }, after: { user: who, roles } });
    return member;
  });
}

/** Removes the user from the space (404 when not a member); one `space.member_remove` entry. */
export async function removeMember(ctx: Ctx, spaceId: string, userId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const { space, user, roles } = await memberChange(tx, ctx, spaceId, userId);
    if (!roles.length) throw notFound("member");
    if (user.active && roles.includes("space_admin")) await keepAnAdmin(tx, spaceId, userId);
    await tx.delete(spaceMembers).where(and(eq(spaceMembers.spaceId, spaceId), eq(spaceMembers.userId, userId)));
    await recordActivity(tx, ctx, { action: "space.member_remove", target: { type: "space", id: spaceId, label: space.name }, before: { user: { id: userId, name: user.name }, roles } });
  });
}
