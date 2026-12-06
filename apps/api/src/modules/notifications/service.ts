import type { Page } from "@starterkit/shared/contracts/common";
import type { NotificationDto, NotificationListQuery, NotificationPreferencesDto, NotificationSummaryDto, UpdateNotificationBody, UpdateNotificationPreferencesBody } from "@starterkit/shared/contracts/notifications";
import { and, eq, gt, ilike, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { decryptSecret, encryptSecret } from "../../kernel/crypto";
import { db, type InTx, type Tx } from "../../kernel/db";
import { ApiError, notFound } from "../../kernel/errors";
import { likeEscape, one, pageQuery, sortSql } from "../../kernel/pagination";
import type { Ctx } from "../auth";
import { memberships, spaces, withSpace } from "../spaces";
import { inboxChanged } from "./realtime";
import { visibleNotification } from "./registry";
import { notificationInboxState as states, notificationItems as items, notificationPreferences as prefs } from "./schema";

export const defaultNotificationPreferences: NotificationPreferencesDto = { animateBell: true, liveUpdates: true, email: true, timeZone: "Asia/Jakarta", quietStart: null, quietEnd: null, version: 0 };
export async function notificationScope<T>(ctx: Ctx, fn: (tx: InTx) => Promise<T>): Promise<T> {
  const member = await memberships(db, ctx.user);
  return withSpace({ spaceIds: [...member.keys()], userId: ctx.user.id }, fn);
}
export function inboxWhere(ctx: Ctx, q?: Partial<NotificationListQuery>) {
  return and(eq(items.recipientId, ctx.user.id), visibleNotification(ctx, items), gt(items.expiresAt, new Date()),
    q?.state === "archived" ? isNotNull(items.archivedAt) : isNull(items.archivedAt),
    q?.state === "unread" ? isNull(items.readAt) : q?.state === "read" ? isNotNull(items.readAt) : undefined,
    q?.q ? ilike(items.title, `%${likeEscape(q.q)}%`) : undefined,
    q?.module ? eq(items.module, q.module) : undefined, q?.category ? eq(items.category, q.category) : undefined, q?.spaceId ? eq(items.spaceId, q.spaceId) : undefined);
}
const dto = (r: typeof items.$inferSelect, spaceName: string | null): NotificationDto => ({
  id: r.id, type: r.type, module: r.module, category: r.category as NotificationDto["category"], title: r.title, body: r.body, href: r.href,
  spaceId: r.spaceId, spaceName, createdAt: r.createdAt.toISOString(), readAt: r.readAt?.toISOString() ?? null,
  archivedAt: r.archivedAt?.toISOString() ?? null, version: r.version,
});
export function notificationPage(ctx: Ctx, query: NotificationListQuery): Promise<Page<NotificationDto>> {
  return notificationScope(ctx, (tx) => {
    const where = inboxWhere(ctx, query);
    return pageQuery({ rows: tx.select({ item: items, spaceName: spaces.name }).from(items).leftJoin(spaces, eq(spaces.id, items.spaceId)).where(where).$dynamic(),
      count: tx.select(one).from(items).where(where).$dynamic(), query,
      orderBy: sortSql(query.sort, { createdAt: items.createdAt, title: items.title }, "-createdAt", items.id),
      map: (r) => dto(r.item, r.spaceName), on: tx });
  });
}
const snapshotAad = (userId: string) => `notification:${userId}:read-all`;
export async function summaryIn(tx: InTx, ctx: Ctx): Promise<NotificationSummaryDto> {
  await tx.insert(states).values({ userId: ctx.user.id }).onConflictDoNothing();
  const [state] = await tx.select().from(states).where(eq(states.userId, ctx.user.id)).for("share");
  const rows = await tx.select({ id: items.id }).from(items).where(inboxWhere(ctx, { state: "unread" })).limit(100);
  return { unread: rows.length, capped: rows.length === 100,
    snapshot: encryptSecret(JSON.stringify({ seq: state!.lastSeq, until: Date.now() + 3600_000 }), snapshotAad(ctx.user.id)), updatedAt: new Date().toISOString() };
}
export const notificationSummary = (ctx: Ctx) => notificationScope(ctx, (tx) => summaryIn(tx, ctx));
export function notificationDetail(ctx: Ctx, id: string) {
  return notificationScope(ctx, async (tx) => {
    const [r] = await tx.select({ item: items, spaceName: spaces.name }).from(items).leftJoin(spaces, eq(spaces.id, items.spaceId))
      .where(and(eq(items.id, id), eq(items.recipientId, ctx.user.id), visibleNotification(ctx, items), gt(items.expiresAt, new Date())));
    if (!r) throw notFound("notification");
    return dto(r.item, r.spaceName);
  });
}
/** Compare-and-set protects a read/unread decision made against an older version on another device. */
export function updateNotification(ctx: Ctx, id: string, b: UpdateNotificationBody) {
  return notificationScope(ctx, async (tx) => {
    const [cur] = await tx.select().from(items).where(and(eq(items.id, id), eq(items.recipientId, ctx.user.id), visibleNotification(ctx, items), gt(items.expiresAt, new Date()))).for("update");
    if (!cur) throw notFound("notification");
    const done = b.action === "read" ? !!cur.readAt : b.action === "unread" ? !cur.readAt : b.action === "archive" ? !!cur.archivedAt : !cur.archivedAt;
    if (!done && cur.version !== b.version) throw new ApiError("invalid_state", "This notification changed on another device. Refresh and try again.");
    if (!done) await tx.update(items).set({ version: cur.version + 1,
      ...(b.action === "read" || b.action === "unread" ? { readAt: b.action === "read" ? new Date() : null } : { archivedAt: b.action === "archive" ? new Date() : null }),
    }).where(eq(items.id, id));
    if (!done) await inboxChanged(tx, ctx.user.id);
    return { ok: true };
  });
}
export function readAllNotifications(ctx: Ctx, snapshot: string) {
  let bound: { seq: number; until: number };
  try {
    bound = JSON.parse(decryptSecret(snapshot, snapshotAad(ctx.user.id))) as typeof bound;
    if (!Number.isSafeInteger(bound.seq) || bound.seq < 0 || !Number.isFinite(bound.until) || bound.until < Date.now()) throw new Error("expired");
  } catch { throw new ApiError("bad_request", "Refresh the notifications before marking them all as read."); }
  return notificationScope(ctx, async (tx) => {
    const changed = await tx.update(items).set({ readAt: new Date(), version: sql`${items.version} + 1` })
      .where(and(inboxWhere(ctx, { state: "unread" }), lte(items.inboxSeq, bound.seq))).returning({ id: items.id });
    if (changed.length) await inboxChanged(tx, ctx.user.id);
    return { changed: changed.length };
  });
}
export async function notificationPreference(userId: string, tx: Tx = db): Promise<NotificationPreferencesDto> {
  const [row] = await tx.select().from(prefs).where(eq(prefs.userId, userId));
  if (!row) return { ...defaultNotificationPreferences };
  const { userId: _id, ...value } = row;
  void _id;
  return value;
}
export async function saveNotificationPreference(ctx: Ctx, b: UpdateNotificationPreferencesBody): Promise<NotificationPreferencesDto> {
  return db.transaction(async (tx) => {
    const { version, ...value } = b;
    const changed = version === 0
      ? await tx.insert(prefs).values({ userId: ctx.user.id, ...value }).onConflictDoNothing().returning()
      : await tx.update(prefs).set({ ...value, version: version + 1 }).where(and(eq(prefs.userId, ctx.user.id), eq(prefs.version, version))).returning();
    if (!changed.length) throw new ApiError("invalid_state", "Your notification preferences changed. Refresh and try again.");
    await inboxChanged(tx, ctx.user.id);
    return notificationPreference(ctx.user.id, tx);
  });
}
