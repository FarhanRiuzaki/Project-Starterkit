// The approvals inbox (GET /approvals): the requests the caller may see, paged in the database. "Waiting for me"
// (`mine`) depends on each request's chain and who is eligible now, so it is read request by request over the
// INBOX_REQUESTS_MAX oldest waiting ones the caller may see.
import type { ApprovalListQuery, ApprovalRowDto } from "@starterkit/shared/contracts/approvals";
import type { FacetsDto, Page } from "@starterkit/shared/contracts/common";
import { isSuperadmin } from "@starterkit/shared/permissions";
import { type Level, type RequestStatus, triggerKey } from "@starterkit/shared/workflows";
import { and, eq, ilike, inArray, or, type SQL, sql } from "drizzle-orm";
import { db, type InTx } from "../../kernel/db";
import { countN, facetOf, likeEscape, pageQuery, sortSql } from "../../kernel/pagination";
import type { Ctx } from "../auth";
import { allTriggers, triggerOf } from "./registry";
import { decidable } from "./requests";
import { approvalRequests as r } from "./schema";
import { userNames } from "./versions";

/** Waiting requests "Waiting for me" checks at most, oldest first; past it the page says `totalCapped`. */
export const INBOX_REQUESTS_MAX = 500;
const trigger = sql<string>`${r.module} || '.' || ${r.kind}`;

/** What the caller may see: requests they asked for, or of triggers whose view permission they hold (a Superadmin: all). */
function visible(ctx: Ctx): SQL | undefined {
  if (isSuperadmin(ctx.user.roles)) return undefined;
  const keys = allTriggers().filter((t) => ctx.perms.has(t.viewPerm)).map((t) => triggerKey(t.module, t.kind));
  return or(eq(r.requestedBy, ctx.user.id), keys.length ? inArray(trigger, keys) : undefined);
}

async function inboxWhere(tx: InTx, ctx: Ctx, q: Omit<ApprovalListQuery, "page" | "pageSize" | "sort">): Promise<{ where: SQL | undefined; capped: boolean }> {
  const like = q.q?.trim() ? `%${likeEscape(q.q.trim())}%` : null;
  const base = and(visible(ctx), q.status?.length ? inArray(r.status, q.status) : undefined, q.trigger?.length ? inArray(trigger, q.trigger) : undefined, like ? ilike(r.label, like) : undefined);
  if (!q.mine) return { where: base, capped: false };
  const read = await tx.select().from(r).where(and(base, eq(r.status, "pending"))).orderBy(r.requestedAt, r.id).limit(INBOX_REQUESTS_MAX + 1);
  // ponytail: past INBOX_REQUESTS_MAX waiting requests "Waiting for me" needs the level check in SQL
  const ok = [...(await decidable(tx, ctx, read.slice(0, INBOX_REQUESTS_MAX)))].filter(([, why]) => why === null).map(([id]) => id);
  return { where: and(base, ok.length ? inArray(r.id, ok) : sql`false`), capped: read.length > INBOX_REQUESTS_MAX };
}

/** GET /approvals: oldest first unless `sort` says otherwise; each row says whether the caller may decide it now. */
export function approvalPage(ctx: Ctx, q: ApprovalListQuery): Promise<Page<ApprovalRowDto>> {
  return db.transaction(async (tx) => {
    const { where, capped } = await inboxWhere(tx, ctx, q);
    const page = await pageQuery({
      rows: tx.select().from(r).where(where).$dynamic(), count: tx.select({ id: r.id }).from(r).where(where).$dynamic(),
      orderBy: sortSql(q.sort, { requestedAt: r.requestedAt, label: sql`lower(${r.label})` }, "requestedAt", r.id), query: q, map: (x) => x, on: tx,
    });
    const why = await decidable(tx, ctx, page.items);
    const names = await userNames(tx, page.items.map((x) => x.requestedBy));
    return {
      ...page,
      ...(capped ? { totalCapped: true } : {}),
      items: page.items.map((x): ApprovalRowDto => ({
        id: x.id, module: x.module, kind: x.kind, trigger: triggerOf(x.module, x.kind)?.label ?? `${x.module}.${x.kind}`,
        subject: { id: x.subjectId, label: x.label, href: x.href }, status: x.status as RequestStatus,
        level: { at: Math.min(x.currentLevel + 1, (x.chain as Level[]).length), of: (x.chain as Level[]).length }, workflowName: x.workflowName, ruleName: x.ruleName,
        requester: x.requestedBy ? { id: x.requestedBy, name: names.get(x.requestedBy) ?? null } : null,
        requestedAt: x.requestedAt.toISOString(), decidedAt: x.decidedAt?.toISOString() ?? null, blocked: why.get(x.id) ?? null,
      })),
    };
  });
}

/** GET /approvals/facets: per status and per trigger, with the other filters applied. */
export function approvalFacets(ctx: Ctx, q: ApprovalListQuery): Promise<FacetsDto> {
  return db.transaction(async (tx) => {
    const s = await inboxWhere(tx, ctx, { ...q, status: undefined });
    const t = await inboxWhere(tx, ctx, { ...q, trigger: undefined });
    return {
      status: facetOf(await tx.select({ v: r.status, n: countN }).from(r).where(s.where).groupBy(r.status)),
      trigger: facetOf(await tx.select({ v: trigger, n: countN }).from(r).where(t.where).groupBy(trigger)),
    };
  });
}
