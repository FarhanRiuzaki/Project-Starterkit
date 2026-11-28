// What a workflow and a connector share (DEC-052): versions draft → in_review → published, the names of who made, sent
// and decided one, and who may decide the version in review (the review of a version is fixed here, never routed
// through a workflow, so nobody locks anyone out).
import { isSuperadmin } from "@starterkit/shared/permissions";
import { inArray } from "drizzle-orm";
import type { InTx } from "../../kernel/db";
import { ApiError } from "../../kernel/errors";
import type { Ctx } from "../auth";
import { users } from "../users";

export type VersionRow = {
  id: string; version: number; status: string; spec: unknown; makerId: string | null; submittedBy: string | null; submittedAt: Date | null;
  decidedBy: string | null; decidedAt: Date | null; reviewComment: string | null; overrideReason: string | null; updatedAt: Date;
};

/** Display names of users by id. */
export async function userNames(tx: InTx, ids: readonly (string | null)[]): Promise<Map<string, string | null>> {
  const uniq = [...new Set(ids.filter((x): x is string => !!x))];
  return new Map(uniq.length ? (await tx.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, uniq))).map((u) => [u.id, u.name]) : []);
}
export const versionPeople = (r: VersionRow | null) => (r ? [r.makerId, r.submittedBy, r.decidedBy] : []);

export function versionDto<S>(r: VersionRow, n: ReadonlyMap<string, string | null>) {
  const p = (id: string | null) => (id ? { id, name: n.get(id) ?? null } : null);
  return {
    id: r.id, version: r.version, status: r.status as "draft" | "in_review" | "published" | "retired", spec: r.spec as S,
    maker: p(r.makerId), submittedBy: p(r.submittedBy), submittedAt: r.submittedAt?.toISOString() ?? null, decidedBy: p(r.decidedBy), decidedAt: r.decidedAt?.toISOString() ?? null,
    reviewComment: r.reviewComment, overrideReason: r.overrideReason, updatedAt: r.updatedAt.toISOString(),
  };
}

/**
 * Why the caller can't publish or send back the version in review, or null; `overrideOnly`: a Superadmin's own version,
 * only by override with a reason. `editors` names who decides ("a workflow manager"), `noun` what waits ("version",
 * "change").
 */
export function reviewRule(ctx: Ctx, open: Pick<VersionRow, "status" | "makerId" | "submittedBy"> | null, canEdit: boolean, editors: string, noun = "version"): { blocked: string | null; overrideOnly: boolean } {
  if (!open || open.status !== "in_review") return { blocked: `No ${noun} waits for approval.`, overrideOnly: false };
  if (!canEdit) return { blocked: `Only ${editors} decides these changes.`, overrideOnly: false };
  const own = open.makerId === ctx.user.id || open.submittedBy === ctx.user.id;
  if (own && isSuperadmin(ctx.user.roles)) return { blocked: null, overrideOnly: true };
  if (own) return { blocked: `You made this ${noun}. Another ${editors.replace(/^an? /, "")} decides it.`, overrideOnly: false };
  return { blocked: null, overrideOnly: false };
}

/**
 * Only a draft's maker edits it: maker-checker counts the maker (and who sent it) as its authors, so a second editor's
 * changes would let them publish what they wrote, and their autosaves would overwrite each other.
 */
export async function assertMaker(tx: InTx, ctx: Ctx, d: { makerId: string | null }, noun = "draft"): Promise<void> {
  if (!d.makerId || d.makerId === ctx.user.id) return;
  const who = (await userNames(tx, [d.makerId])).get(d.makerId) ?? "someone else";
  throw new ApiError("invalid_state", `This ${noun} is ${who}'s. Ask them to send it for approval or discard it, then start your own.`);
}

/** The error code of a refused review: the version's own author, a version not in review, else no right to decide. */
export const reviewCode = (ctx: Ctx, d: Pick<VersionRow, "status" | "makerId" | "submittedBy">) => (d.makerId === ctx.user.id || d.submittedBy === ctx.user.id ? "self_approval" : d.status !== "in_review" ? "invalid_state" : "forbidden");
