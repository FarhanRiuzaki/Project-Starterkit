import { sql } from "drizzle-orm";
import { client, type InTx } from "./db";

/** Transport hints only. Durable state remains in tables; PostgreSQL delivers these only after commit. */
export async function signalIn(tx: InTx, channel: string, payload: string): Promise<void> {
  await tx.execute(sql`select pg_notify(${channel}, ${payload})`);
}

/** Bun shares one dedicated LISTEN connection and re-subscribes after reconnect; callers resync on ready. */
export const listenSignal = (channel: string, receive: (payload: string) => void, ready: () => void) =>
  client.listen(channel, receive, ready);
