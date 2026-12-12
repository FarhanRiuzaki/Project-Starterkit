import { and, eq, ilike, inArray, isNull, or } from "drizzle-orm";
import type { ReportSendDto, ReportSendListQuery, SendReportBody } from "@starterkit/shared/contracts/reports";
import type { InTx } from "../../kernel/db";
import { ApiError, notFound } from "../../kernel/errors";
import { enqueue, QUEUES } from "../../kernel/jobs";
import { likeEscape, one, pageQuery, sortSql } from "../../kernel/pagination";
import { recordActivity } from "../audit";
import { currentMutationActor, type Ctx } from "../auth";
import { activeSpace, allowHost, deliveryScope, destinationRow, sameEndpoint, snapshot } from "./destinations";
import { fileForScope, readyArtifact, reportAccess, scopeOf } from "./file-access";
import { reportActionAvailable } from "./readiness";
import { visibleFileRows } from "./files";
import type { DatasetScope } from "./registry";
import { reportFiles as files, reportSends as sends } from "./schema";
import { projectAttempts } from "./attempt-events";
import { withAttemptHistory } from "./attempt-history";
import { safeFilename } from "./storage";

export type SendRow = typeof sends.$inferSelect;
export const sendDto = (s: SendRow): ReportSendDto => ({
  id: s.id,
  fileId: s.fileId,
  destinationId: s.destinationId,
  destination: s.endpoint.name,
  filename: s.filename,
  state: s.state,
  attempts: s.attempts,
  attemptHistory: projectAttempts(s.attempts, s.state, []),
  detail: s.detail,
  checkedAt: s.checkedAt?.toISOString() ?? null,
  checking: !!s.checkId,
  createdAt: s.createdAt.toISOString(),
});
export async function deliveryAccess(tx: InTx, scope: DatasetScope) {
  const access = await reportAccess(tx, scope);
  if (!["report.view", "report.download", "report.deliver"].every((p) => access.can(p))) throw new ApiError("forbidden");
  return access;
}
export async function sendInputs(tx: InTx, s: SendRow) {
  const scope = { userId: s.actorId, spaceId: s.spaceId };
  if (s.state === "sending" && !s.endpoint.revision) throw new ApiError("invalid_state", "Confirm the current destination before sending.");
  await activeSpace(tx, s.spaceId);
  await deliveryAccess(tx, scope);
  const file = readyArtifact(await fileForScope(tx, scope, s.fileId, "report.download"));
  const destination = await destinationRow(tx, s.spaceId, s.destinationId);
  if (
    !sameEndpoint(s.endpoint, snapshot(destination)) ||
    file.attempt !== s.fileAttempt ||
    file.checksum !== s.checksum ||
    file.bytes !== s.bytes
  )
    throw new ApiError("invalid_state", "The file or destination has changed.");
  allowHost(destination.host);
  return { file, destination };
}
export const sendTarget = (id: string) => ({ type: "report_send", id, label: "Report delivery" });
export async function createSend(ctx: Ctx, fileId: string, input: SendReportBody) {
  const available = await reportActionAvailable("deliver");
  return deliveryScope(ctx, async (tx) => {
    const scope = scopeOf(ctx);
    const [locked] = await tx
      .select({ id: files.id })
      .from(files)
      .where(and(eq(files.id, fileId), eq(files.spaceId, scope.spaceId)))
      .for("update");
    const actor = await currentMutationActor(tx, ctx, null, "request");
    await activeSpace(tx, scope.spaceId);
    await deliveryAccess(tx, scope);
    if (!locked) throw notFound("report file");
    const file = readyArtifact(await fileForScope(tx, scope, fileId, "report.download"));
    const key = and(eq(sends.spaceId, scope.spaceId), eq(sends.actorId, scope.userId), eq(sends.idempotencyKey, input.idempotencyKey));
    const replay = async () => {
      const [s] = await tx.select().from(sends).where(key);
      if (s && (s.fileId !== fileId || s.destinationId !== input.destinationId || s.endpoint.revision !== input.destinationRevision))
        throw new ApiError("duplicate");
      return s;
    };
    const previous = await replay();
    if (previous) return sendDto(previous);
    const destination = await destinationRow(tx, scope.spaceId, input.destinationId);
    allowHost(destination.host);
    if (destination.revision !== input.destinationRevision)
      throw new ApiError("invalid_state", "The destination changed. Select its current settings and confirm again.");
    const [outstanding] = await tx
      .select(one)
      .from(sends)
      .where(
        and(
          eq(sends.spaceId, scope.spaceId),
          eq(sends.fileId, fileId),
          eq(sends.destinationId, destination.id),
          or(inArray(sends.state, ["queued", "sending"]), and(eq(sends.state, "unknown"), isNull(sends.checkedAt)))
        )
      )
      .limit(1);
    if (outstanding)
      throw new ApiError("invalid_state", "Wait for the outstanding delivery or check its uncertain result before sending again.");
    if (!available) throw new ApiError("unavailable");
    const [s] = await tx
      .insert(sends)
      .values({
        spaceId: scope.spaceId,
        id: Bun.randomUUIDv7(),
        fileId,
        destinationId: destination.id,
        actorId: scope.userId,
        actorName: actor.user.name,
        endpoint: snapshot(destination),
        filename: safeFilename(String(file.policyContext.filename), file.versionSnapshot.spec.output.format),
        checksum: file.checksum!,
        fileAttempt: file.attempt!,
        bytes: file.bytes,
        idempotencyKey: input.idempotencyKey,
      })
      .onConflictDoNothing()
      .returning();
    if (!s) {
      const winner = await replay();
      if (winner) return sendDto(winner);
      throw new ApiError("duplicate");
    }
    await enqueue(QUEUES.reportSend, { spaceId: s.spaceId, sendId: s.id }, { key: s.id, tx });
    await recordActivity(tx, actor, { action: "report.send", target: sendTarget(s.id), after: { state: s.state } });
    return sendDto(s);
  });
}
export function sendPage(ctx: Ctx, q: ReportSendListQuery) {
  return deliveryScope(ctx, async (tx) => {
    await currentMutationActor(tx, ctx, null, "request");
    const scope = scopeOf(ctx),
      access = await deliveryAccess(tx, scope);
    const where = and(
      await visibleFileRows(tx, scope, access),
      eq(sends.spaceId, scope.spaceId),
      access.superadmin ? undefined : eq(sends.actorId, scope.userId),
      q.q ? ilike(sends.filename, "%" + likeEscape(q.q) + "%") : undefined,
      q.fileId ? eq(sends.fileId, q.fileId) : undefined,
      q.state ? eq(sends.state, q.state) : undefined
    );
    const page = await pageQuery({
      rows: tx.select().from(sends).innerJoin(files, eq(files.id, sends.fileId)).where(where).$dynamic(),
      count: tx.select(one).from(sends).innerJoin(files, eq(files.id, sends.fileId)).where(where).$dynamic(),
      on: tx,
      query: q,
      orderBy: sortSql(q.sort, { createdAt: sends.createdAt, state: sends.state }, "-createdAt", sends.id),
      map: (r) => sendDto(r.report_sends),
    });
    return { ...page, items: await withAttemptHistory(tx, page.items) };
  });
}
export async function checkDelivery(ctx: Ctx, id: string) {
  const available = await reportActionAvailable("checkDelivery");
  return deliveryScope(ctx, async (tx) => {
    const scope = scopeOf(ctx);
    const [s] = await tx
      .select()
      .from(sends)
      .where(and(eq(sends.spaceId, scope.spaceId), eq(sends.id, id)))
      .for("update");
    const actor = await currentMutationActor(tx, ctx, null, "request"),
      access = await deliveryAccess(tx, scope);
    if (!s || (s.actorId !== scope.userId && !access.superadmin)) throw notFound("report send");
    await sendInputs(tx, s);
    if (s.state !== "unknown") throw new ApiError("invalid_state", "Only uncertain deliveries can be checked.");
    if (s.checkId) return sendDto(s);
    if (!available) throw new ApiError("unavailable");
    const checkId = Bun.randomUUIDv7();
    await tx.update(sends).set({ checkId, dueAt: new Date() }).where(eq(sends.id, id));
    await enqueue(QUEUES.reportSend, { spaceId: s.spaceId, sendId: id, checkId }, { key: checkId, tx });
    await recordActivity(tx, actor, { action: "report.check_delivery", target: sendTarget(id), after: { state: s.state } });
    return sendDto({ ...s, checkId });
  });
}
