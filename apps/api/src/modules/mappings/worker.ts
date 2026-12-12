import { and, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { db, type InTx } from "../../kernel/db";
import { ApiError } from "../../kernel/errors";
import { QUEUES, type JobHandler } from "../../kernel/jobs";
import { recordActivity } from "../audit";
import { callBoundOperation } from "../integrations";
import { withSpace } from "../spaces";
import { users } from "../users";
import { mappingRow, requireGrant, versionRow } from "./access";
import { notifyMapping } from "./notifications";
import { requireEditable } from "./rules";
import { validatedPayload } from "./validation";
import { mappingExecutions as executions } from "./schema";

const jobData = z.strictObject({ spaceId: z.uuid(), executionId: z.uuid() });
type Row = typeof executions.$inferSelect;
type Terminal = "succeeded" | "failed" | "unknown";
class AlreadyClaimed extends Error {}

async function finish(tx: InTx, row: Row, status: Terminal, from: Row["status"][]) {
  const [updated] = await tx
    .update(executions)
    .set({ status, finishedAt: new Date() })
    .where(
      and(eq(executions.id, row.id), eq(executions.spaceId, row.spaceId), ne(executions.status, status), inArray(executions.status, from)),
    )
    .returning({ id: executions.id });
  if (!updated) return;
  const mapping = await mappingRow(tx, row.spaceId, row.mappingId);
  const [actor] = await tx.select({ id: users.id, name: users.name }).from(users).where(eq(users.id, row.actorId));
  await recordActivity(
    tx,
    { user: actor ?? { id: row.actorId, name: "Former user" } },
    {
      action: "mapping.finish",
      target: { type: "mapping", id: mapping.id, label: mapping.name },
      after: { executionId: row.id, versionId: row.versionId, environment: row.environment, status },
    },
  );
  await notifyMapping(tx, null, status, mapping, row.id, row.actorId);
}

/** Running means the fence committed and the connector might have received the mutation. Redelivery only records uncertainty. */
export async function executeMapping(on: typeof db, data: unknown) {
  const { spaceId, executionId } = jobData.parse(data);
  const scoped = <T>(f: (tx: InTx) => Promise<T>) => withSpace({ spaceIds: [spaceId], userId: null }, f, on);
  const pending = await scoped(async (tx) => {
    const [row] = await tx
      .select()
      .from(executions)
      .where(and(eq(executions.spaceId, spaceId), eq(executions.id, executionId)))
      .for("update");
    if (!row) return;
    if (row.status === "running") await finish(tx, row, "unknown", ["running"]);
    if (row.status !== "queued") return;
    return { row, version: await versionRow(tx, spaceId, row.mappingId, row.versionId) };
  });
  if (!pending) return;
  const { row, version } = pending;
  let status: Terminal;
  let claimedHere = false;
  try {
    const pin = version.spec.operation;
    const result = await callBoundOperation(
      {
        spaceId,
        mappingId: row.mappingId,
        mappingVersionId: version.id,
        executionId,
        workerUserId: row.actorId,
        bindingId: pin.bindingId,
        operationKey: pin.operationKey,
        expectedConnectorVersionId: pin.connectorVersionId,
        expectedSchemaHash: pin.schemaHash,
        environment: row.environment,
        origin: row.origin,
        operationCallId: row.operationCallId,
        lockOwner: async (tx) => {
          requireEditable(await mappingRow(tx, spaceId, row.mappingId, true));
          const [now] = await tx.select({ status: executions.status }).from(executions).where(eq(executions.id, executionId)).for("update");
          if (now?.status !== "queued") throw new AlreadyClaimed();
          const current = await versionRow(tx, spaceId, row.mappingId, version.id);
          if (current.status !== "published" || current.specHash !== version.specHash) throw new ApiError("invalid_state");
        },
        preparePayload: async (tx) => {
          await requireGrant(tx, spaceId, row.actorId, row.test ? "mapping.test" : "mapping.view");
          const built = await validatedPayload(tx, { spaceId, userId: row.actorId }, version.spec, row.subjectId, row.environment);
          return { body: built.payload, maskedTargetPaths: built.trace.filter((t) => t.masked).map((t) => t.path) };
        },
        beforeDispatch: async (tx, callId) => {
          const [claimed] = await tx
            .update(executions)
            .set({ status: "running" })
            .where(and(eq(executions.id, row.id), eq(executions.status, "queued"), eq(executions.operationCallId, callId)))
            .returning({ id: executions.id });
          if (!claimed) throw new AlreadyClaimed();
          claimedHere = true;
        },
      },
      on,
    );
    status = result.outcome === "timeout" ? "unknown" : result.outcome === "ok" && result.success !== false ? "succeeded" : "failed";
  } catch (error) {
    if (error instanceof AlreadyClaimed) return;
    // Only a committed fence is uncertain. Database/transport exceptions after send never enqueue a second call.
    await scoped(async (tx) => {
      const [now] = await tx.select({ status: executions.status }).from(executions).where(eq(executions.id, row.id)).for("update");
      if (now?.status === "running" && claimedHere) await finish(tx, row, "unknown", ["running"]);
      else if (now?.status === "queued") {
        if (!(error instanceof ApiError)) throw error;
        await finish(tx, row, "failed", ["queued"]);
      }
    });
    return;
  }
  await scoped((tx) => finish(tx, row, status, ["running", "unknown"]));
}
export const mappingHandlers = (on: typeof db): Record<typeof QUEUES.mappingExecute, JobHandler> => ({
  [QUEUES.mappingExecute]: (job) => executeMapping(on, job.data),
});
