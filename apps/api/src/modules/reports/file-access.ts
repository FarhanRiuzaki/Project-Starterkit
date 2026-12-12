import { and, eq } from "drizzle-orm";
import { isSuperadmin } from "@starterkit/shared/permissions";
import type { InTx } from "../../kernel/db";
import { ApiError, notFound } from "../../kernel/errors";
import { currentMutationActor, rolesOf, type Ctx } from "../auth";
import { spaceAccessOf } from "../spaces";
import { users } from "../users";
import { datasetFor, type DatasetScope } from "./registry";
import { reportFiles } from "./schema";

export type FileRow = typeof reportFiles.$inferSelect;
export const scopeOf = (ctx: Ctx) => ({ spaceId: ctx.space!.id, userId: ctx.user.id });
export async function reportAccess(tx: InTx, scope: DatasetScope) {
  const [user] = await tx.select({ roles: rolesOf(users.id) }).from(users)
    .where(and(eq(users.id, scope.userId), eq(users.isActive, true), eq(users.mustChangePassword, false)));
  if (!user) throw new ApiError("forbidden");
  const superadmin = isSuperadmin(user.roles);
  const access = await spaceAccessOf(tx, scope.userId, scope.spaceId);
  return { superadmin, can: (permission: string) => superadmin || access.can.has(permission) };
}
export async function fileProvider(tx: InTx, scope: DatasetScope, f: Pick<FileRow,"datasetKey" | "datasetVersion" | "policyVersion">) {
  const provider = datasetFor(f.datasetKey, f.datasetVersion);
  if (!provider || f.policyVersion !== 1 || !await provider.authorize(tx, scope) ||
    !await provider.authorizeArtifact(tx, scope, { policyVersion: f.policyVersion, datasetVersion: f.datasetVersion })) throw new ApiError("forbidden");
  return provider;
}
export async function fileForActor(tx: InTx, ctx: Ctx, fileId: string, permission: "report.view" | "report.download") {
  await currentMutationActor(tx, ctx, null, "request");
  return fileForScope(tx, scopeOf(ctx), fileId, permission);
}
export async function fileForScope(tx: InTx, scope: DatasetScope, fileId: string, permission: "report.view" | "report.download") {
  const access = await reportAccess(tx, scope);
  if (!access.can("report.view") || !access.can(permission)) throw new ApiError("forbidden");
  const [f] = await tx.select().from(reportFiles).where(and(eq(reportFiles.spaceId, scope.spaceId), eq(reportFiles.id, fileId),
    access.superadmin ? undefined : eq(reportFiles.requesterId, scope.userId)));
  if (!f) throw notFound("report file");
  if (f.masking === "full" && !access.can("report.download_full")) throw new ApiError("forbidden");
  await fileProvider(tx, scope, f);
  return f;
}
/** Reusable inside a space-scoped transaction for download and manual delivery. */
export async function authorizeReportFile(tx: InTx, ctx: Ctx, fileId: string): Promise<FileRow> {
  return readyArtifact(await fileForActor(tx, ctx, fileId, "report.download"));
}
export function readyArtifact(f: FileRow) {
  if (f.expiresAt.getTime() <= Date.now() || f.state === "expired") throw notFound("report file");
  if (f.state !== "ready" || !f.checksum || !f.attempt || !f.relativePath) throw new ApiError("invalid_state", "This report file is not ready to download.");
  return f;
}
