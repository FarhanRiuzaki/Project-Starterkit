import type { ConnectorRowDto } from "@starterkit/shared/contracts/integrations";
import type { Environment } from "@starterkit/shared/integrations";
import { and, eq, isNotNull, or, sql, type SQL } from "drizzle-orm";
import type { InTx } from "../../kernel/db";
import { connectorCalls as calls } from "./schema";
import type { SendResult } from "./transport";

export const OPEN_AFTER = 5, OPEN_MS = 60_000;
export const PAUSED = "The provider is unreachable: calls paused for 60 s.";
const FAILURE_MESSAGE = "couldn't be reached|certificate|No token from the provider";
const failure = new RegExp(FAILURE_MESSAGE);
export const transportFailed = (r: SendResult) => (r.outcome === "not_sent" && failure.test(r.message)) || (r.outcome === "timeout" && r.status === null);

/** Project the link from this reader's retained operation results. Token requests, editor trials and calls
 * stopped by an already-open breaker do not advance the operational failure counter. */
export async function visibleLinks(tx: InTx, visible: SQL, active: { id: string; env: Environment }[]) {
  const links = new Map<string, ConnectorRowDto["link"]>();
  if (!active.length) return links;
  const failure = sql`(${calls.outcome} = 'timeout' and ${calls.httpStatus} is null)
    or (${calls.outcome} = 'not_sent' and coalesce(${calls.message}, '') ~ ${FAILURE_MESSAGE})`;
  const finished = sql`extract(epoch from ${calls.startedAt}) * 1000 + ${calls.durationMs}`;
  // Newest to oldest: only rows before the first non-failure are in the visible consecutive failure run.
  const ranked = tx.select({ connectorId: calls.connectorId, finished: sql`${finished}`.as("finished"),
    resets: sql`count(*) filter (where not (${failure})) over (partition by ${calls.connectorId}
      order by ${finished} desc, ${calls.id} desc rows unbounded preceding)`.as("resets") })
    .from(calls).where(and(visible, isNotNull(calls.operationKey),
      or(...active.map(a => and(eq(calls.connectorId, a.id), eq(calls.environment, a.env)))),
      sql`(${calls.spaceId} is not null or (${calls.origin}->>'module', ${calls.origin}->>'kind') is distinct from ('integrations','try'))`,
      sql`(${calls.outcome} <> 'not_sent' or ${calls.message} is distinct from ${PAUSED})`)).as("visible_link_calls");
  const runs = await tx.select({ id: ranked.connectorId, ended: sql`max(${ranked.finished})`.mapWith(Number),
    length: sql`count(*) filter (where ${ranked.resets} = 0)`.mapWith(Number) }).from(ranked).groupBy(ranked.connectorId);
  const now = Date.now();
  for (const run of runs) {
    const failures = run.length % OPEN_AFTER;
    const paused = run.length > 0 && failures === 0 && run.ended + OPEN_MS > now;
    links.set(run.id, { state: run.length === 0 ? "answered" : paused ? "paused" : "failing", failures });
  }
  return links;
}
