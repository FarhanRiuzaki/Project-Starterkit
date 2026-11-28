// The approvals inbox (GET /approvals): the requests the caller may see, paged in the database. "Waiting for me"
// (`mine`) depends on each request's chain and who is eligible now: it is read over the INBOX_REQUESTS_MAX oldest
// waiting ones the caller may see, in a bounded number of queries (requests.ts decidable: who a group counts is read
// once per distinct group, the decisions and names in one query each).
import type { ApprovalListQuery, ApprovalRowDto } from "@starterkit/shared/contracts/approvals";
import type { FacetsDto, Page } from "@starterkit/shared/contracts/common";
import { isSuperadmin } from "@starterkit/shared/permissions";
import { type Level, type RequestStatus, triggerKey } from "@starterkit/shared/workflows";
import { and, eq, ilike, inArray, isNull, ne, or, type SQL, sql } from "drizzle-orm";
import type { InTx } from "../../kernel/db";
import { countN, facetOf, likeEscape, pageQuery, sortSql } from "../../kernel/pagination";
import type { Ctx } from "../auth";
import { allTriggers, triggerOf } from "./registry";
import { decidable, inScope, type Spaces } from "./requests";
import { approvalRequests as r } from "./schema";
import { userNames } from "./versions";

/** Waiting requests "Waiting for me" checks at most, oldest first; past it the page says `totalCapped`. */
export const INBOX_REQUESTS_MAX = 500;
const trigger = sql<string>`${r.module} || '.' || ${r.kind}`;

/**
 * What the caller may see (requests.ts canSee, in SQL): a global request they asked for or of a trigger whose view
 * permission they hold; a space's request of a space they are a member of (a Superadmin: all).
 */
function visible(ctx: Ctx, spaces: Spaces): SQL | undefined {
  if (isSuperadmin(ctx.user.roles)) return undefined;
  const keys = allTriggers().filter((t) => t.viewPerm && ctx.perms.has(t.viewPerm)).map((t) => triggerKey(t.module, t.kind));
  const member = [...spaces.keys()];
  return or(
    and(isNull(r.spaceId), or(eq(r.requestedBy, ctx.user.id), keys.length ? inArray(trigger, keys) : undefined)),
    member.length ? inArray(r.spaceId, member) : undefined,
  );
}

type Filters = Omit<ApprovalListQuery, "page" | "pageSize" | "sort">;
const filtersOf = (ctx: Ctx, spaces: Spaces, q: Filters): SQL | undefined => {
  const like = q.q?.trim() ? `%${likeEscape(q.q.trim())}%` : null;
  return and(visible(ctx, spaces), q.status?.length ? inArray(r.status, q.status) : undefined, q.trigger?.length ? inArray(trigger, q.trigger) : undefined, like ? ilike(r.label, like) : undefined);
};

/**
 * "Waiting for me": of the INBOX_REQUESTS_MAX oldest waiting requests the filters keep, the ones the caller may decide
 * now, read in a bounded number of queries (decidable). The facets reuse one answer for both their counts.
 */
async function waitingForMe(tx: InTx, ctx: Ctx, where: SQL | undefined): Promise<{ ids: string[]; capped: boolean }> {
  const read = await tx.select().from(r).where(and(where, eq(r.status, "pending"), or(isNull(r.requestedBy), ne(r.requestedBy, ctx.user.id)))).orderBy(r.requestedAt, r.id).limit(INBOX_REQUESTS_MAX + 1);
  const why = await decidable(tx, ctx, read.slice(0, INBOX_REQUESTS_MAX));
  return { ids: [...why].filter(([, w]) => w === null).map(([id]) => id), capped: read.length > INBOX_REQUESTS_MAX };
}
const among = (ids: string[]) => (ids.length ? inArray(r.id, ids) : sql`false`);

/** GET /approvals: oldest first unless `sort` says otherwise; each row says whether the caller may decide it now. */
export function approvalPage(ctx: Ctx, q: ApprovalListQuery): Promise<Page<ApprovalRowDto>> {
  return inScope(ctx, async (tx, spaces) => {
    const mine = q.mine ? await waitingForMe(tx, ctx, filtersOf(ctx, spaces, q)) : null;
    const where = mine ? and(filtersOf(ctx, spaces, q), among(mine.ids)) : filtersOf(ctx, spaces, q);
    const capped = !!mine?.capped;
    const page = await pageQuery({
      rows: tx.select().from(r).where(where).$dynamic(), count: tx.select({ id: r.id }).from(r).where(where).$dynamic(),
      orderBy: sortSql(q.sort, { requestedAt: r.requestedAt, label: sql`lower(${r.label})` }, "requestedAt", r.id), query: q, map: (x) => x, on: tx,
    });
    // "waiting for me" already knows every row is the caller's to decide
    const why = mine ? new Map(page.items.map((x) => [x.id, null])) : await decidable(tx, ctx, page.items);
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
  return inScope(ctx, async (tx, spaces) => {
    // the caller's to decide is read once, without the two facet filters, then each count adds the other one
    const mine = q.mine ? await waitingForMe(tx, ctx, filtersOf(ctx, spaces, { ...q, status: undefined, trigger: undefined })) : null;
    const where = (f: Filters) => and(filtersOf(ctx, spaces, f), mine ? among(mine.ids) : undefined);
    return {
      status: facetOf(await tx.select({ v: r.status, n: countN }).from(r).where(where({ ...q, status: undefined })).groupBy(r.status)),
      trigger: facetOf(await tx.select({ v: trigger, n: countN }).from(r).where(where({ ...q, trigger: undefined })).groupBy(trigger)),
    };
  });
}
