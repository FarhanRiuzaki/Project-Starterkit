import { z } from "zod";
import { and, eq, ilike } from "drizzle-orm";
import type { ExecutionDto, MappingExecutionListQuery } from "@starterkit/shared/contracts/mappings";
import type { InTx } from "../../kernel/db";
import { ApiError, notFound } from "../../kernel/errors";
import { enqueue, QUEUES } from "../../kernel/jobs";
import { likeEscape, one, pageQuery, sortSql } from "../../kernel/pagination";
import { specHash } from "../../kernel/versions";
import { recordActivity } from "../audit";
import type { Ctx } from "../auth";
import { visibleOperationCallId, type CallOrigin } from "../integrations";
import { withSpace } from "../spaces";
import { inSpace, mappingRow, requestActor, versionRow } from "./access";
import { requireEditable } from "./rules";
import { validatedPayload } from "./validation";
import { mappingExecutions as executions, mappingVersions } from "./schema";

type Row = typeof executions.$inferSelect;
export type MappingCommand = {
  spaceId: string;
  mappingId: string;
  subjectId: string;
  idempotencyKey: string;
  origin: CallOrigin;
  environment: "dev" | "prod";
};
const limits = z.object({
  spaceId: z.uuid(),
  mappingId: z.uuid(),
  subjectId: z.string().min(1).max(128),
  idempotencyKey: z.string().min(1).max(128),
  environment: z.enum(["dev", "prod"]),
  origin: z.object({
    module: z.string().min(1).max(80),
    kind: z.string().min(1).max(80),
    refId: z.string().min(1).max(128).nullable(),
    label: z.string().min(1).max(240),
    href: z.string().max(500).nullable(),
  }),
});
function dto(r: Row, operationCallId: string | null = null): ExecutionDto {
  return {
    id: r.id,
    mappingId: r.mappingId,
    versionId: r.versionId,
    actorId: r.actorId,
    subjectId: r.subjectId,
    environment: r.environment,
    status: r.status,
    createdAt: r.createdAt.toISOString(),
    finishedAt: r.finishedAt?.toISOString() ?? null,
    operationCallId,
  };
}
async function queue(tx: InTx, ctx: Ctx, input: MappingCommand, testVersion?: string) {
  const cmd = limits.parse(input);
  if (ctx.space && ctx.space.id !== cmd.spaceId) throw new ApiError("forbidden");
  const row = await mappingRow(tx, cmd.spaceId, cmd.mappingId, true);
  const permission = testVersion ? "mapping.test" : "mapping.view";
  const actor = await requestActor(tx, ctx, row.spaceId, permission);
  const inputHash = specHash({
    mappingId: row.id,
    actorId: actor.user.id,
    subjectId: cmd.subjectId,
    origin: cmd.origin,
    environment: cmd.environment,
    test: !!testVersion,
  });
  const [prior] = await tx
    .select()
    .from(executions)
    .where(and(eq(executions.mappingId, row.id), eq(executions.actorId, actor.user.id), eq(executions.idempotencyKey, cmd.idempotencyKey)));
  const selected = testVersion ? await versionRow(tx, row.spaceId, row.id, testVersion) : null;
  if (selected && selected.status !== "published" && selected.id !== prior?.versionId)
    throw new ApiError("invalid_state", "Select the published mapping version.");
  if (prior) {
    if (prior.inputHash !== inputHash) throw new ApiError("duplicate", "This key was used for different execution inputs.");
    return dto(prior);
  }
  requireEditable(row);
  const version =
    selected ??
    (
      await tx
        .select()
        .from(mappingVersions)
        .where(
          and(eq(mappingVersions.spaceId, row.spaceId), eq(mappingVersions.mappingId, row.id), eq(mappingVersions.status, "published")),
        )
    )[0];
  if (!version) throw new ApiError("invalid_state", "Select the published mapping version.");
  await validatedPayload(tx, { spaceId: row.spaceId, userId: actor.user.id }, version.spec, cmd.subjectId, cmd.environment);
  await requestActor(tx, ctx, row.spaceId, permission);
  const [created] = await tx
    .insert(executions)
    .values({
      id: Bun.randomUUIDv7(),
      ...cmd,
      versionId: version.id,
      actorId: actor.user.id,
      test: !!testVersion,
      inputHash,
      operationCallId: Bun.randomUUIDv7(),
    })
    .returning();
  await enqueue(QUEUES.mappingExecute, { spaceId: row.spaceId, executionId: created!.id }, { key: created!.id, tx });
  await recordActivity(tx, actor, {
    action: "mapping.queue",
    target: { type: "mapping", id: row.id, label: row.name },
    after: { executionId: created!.id, versionId: version.id, environment: cmd.environment, status: "queued" },
  });
  return dto(created!);
}
/** The owner checks its business permission before this call; its write, our execution and the job commit together. */
export function runMapping(tx: InTx, ctx: Ctx, input: MappingCommand): Promise<ExecutionDto> {
  return withSpace({ spaceIds: [input.spaceId], userId: ctx.user.id }, (scoped) => queue(scoped, ctx, input), tx);
}
export function testMapping(ctx: Ctx, id: string, versionId: string, b: { subjectId: string; idempotencyKey: string }) {
  return inSpace(ctx, (tx) =>
    queue(
      tx,
      ctx,
      {
        spaceId: ctx.space!.id,
        mappingId: id,
        subjectId: b.subjectId,
        idempotencyKey: b.idempotencyKey,
        environment: "dev",
        origin: {
          module: "mappings",
          kind: "test",
          refId: id,
          label: "Mapping test",
          href: "/spaces/" + ctx.space!.id + "/mappings/" + id,
        },
      },
      versionId,
    ),
  );
}
export function executionPage(ctx: Ctx, id: string, q: MappingExecutionListQuery) {
  return inSpace(ctx, async (tx) => {
    await mappingRow(tx, ctx.space!.id, id);
    const where = and(
      eq(executions.spaceId, ctx.space!.id),
      eq(executions.mappingId, id),
      q.q ? ilike(executions.status, "%" + likeEscape(q.q) + "%") : undefined,
    );
    return pageQuery({
      rows: tx.select().from(executions).where(where).$dynamic(),
      count: tx.select(one).from(executions).where(where).$dynamic(),
      orderBy: sortSql(q.sort, { createdAt: executions.createdAt, status: executions.status }, "-createdAt", executions.id),
      query: q,
      map: (r) => dto(r),
      on: tx,
    });
  });
}
export async function executionDetail(ctx: Ctx, id: string, executionId: string) {
  const row = await inSpace(ctx, async (tx) => {
    const [r] = await tx
      .select()
      .from(executions)
      .where(and(eq(executions.spaceId, ctx.space!.id), eq(executions.mappingId, id), eq(executions.id, executionId)));
    if (!r) throw notFound("mapping execution");
    return r;
  });
  const link = await visibleOperationCallId(
    ctx,
    { spaceId: row.spaceId, mappingId: id, mappingVersionId: row.versionId, executionId },
    row.operationCallId,
  );
  return dto(row, link);
}
