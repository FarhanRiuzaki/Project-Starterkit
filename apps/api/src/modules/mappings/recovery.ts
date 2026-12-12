import { and, eq, gt, inArray, lte, sql } from "drizzle-orm";
import type { Tx } from "../../kernel/db";
import { boss, QUEUES } from "../../kernel/jobs";
import { spaces, withSpace } from "../spaces";
import { mappingExecutions as executions } from "./schema";
import { finishExecution } from "./worker";

const BATCH = 50;

/** Clear a dead queue owner's unfinished executions. Existing and new jobs use the execution UUID as singleton key. */
export async function recoverMappingExecutions(on: Tx): Promise<number> {
  let recovered = 0,
    lastSpace: string | undefined;
  for (;;) {
    const page = await on
      .select({ id: spaces.id })
      .from(spaces)
      .where(lastSpace ? gt(spaces.id, lastSpace) : undefined)
      .orderBy(spaces.id)
      .limit(BATCH);
    for (const { id: spaceId } of page) {
      const scope = { spaceIds: [spaceId], userId: null };
      const due = and(
        eq(executions.spaceId, spaceId),
        inArray(executions.status, ["queued", "running"]),
        lte(executions.checkAfter, sql`now()`),
      );
      // Live rows are deferred, so they cannot occupy every subsequent batch ahead of a stranded row.
      const candidates = await withSpace(
        scope,
        (tx) => tx.select({ id: executions.id }).from(executions).where(due).orderBy(executions.checkAfter, executions.id).limit(BATCH),
        on,
      );
      for (const { id } of candidates) {
        const [job] = await (await boss()).findJobs(QUEUES.mappingExecute, { key: id, limit: 1 });
        const live = job && (job.state === "created" || job.state === "retry" || job.state === "active");
        const changed = await withSpace(
          scope,
          async (tx) => {
            // The owner may have finished or renewed between selecting candidates and observing pg-boss.
            const [row] = await tx
              .select()
              .from(executions)
              .where(and(due, eq(executions.id, id)))
              .for("update", { skipLocked: true });
            if (!row || (row.status !== "queued" && row.status !== "running")) return false;
            if (live) {
              await tx
                .update(executions)
                .set({ checkAfter: sql`clock_timestamp() + interval '5 minutes'` })
                .where(eq(executions.id, id));
              return false;
            }
            return finishExecution(tx, row, row.status === "running" ? "unknown" : "failed", row.status, row.attemptId);
          },
          on,
        );
        if (changed) recovered++;
      }
    }
    if (page.length < BATCH) return recovered;
    lastSpace = page.at(-1)!.id;
  }
}
