import { sql } from "drizzle-orm";
import type { Tx } from "./db";

/** PostgreSQL advisory lock keys (bigint), one per critical section, all here so no two sections share a key by accident. */
export const LOCKS = {
  /** db/migrate.ts: one migration runner at a time per database (session lock). */
  migrations: 7_340_211_001n,
  /** Permission catalog writes (POST /v1/permissions). */
  catalog: 50_001n,
  /** Changes that can lower the number of active Superadmins. */
  superadmin: 50_002n,
  /** The clean-up job: one instance at a time across API processes. */
  janitor: 50_003n,
  /** Changes that can lower the number of space_admin members of a space. */
  spaceAdmins: 50_004n,
  /** Adding monthly partitions to a space-owned table (kernel/partitions.ts): two callers never create one month at once. */
  partitions: 50_005n,
  /** Initial report volume provisioning is serialized once per database. */
  reportStorage: 50_006n,
} as const;

export type LockName = keyof typeof LOCKS;

/** Two-key advisory locks: a kind (int) and a hashed key. Two keys that hash alike wait on each other, never run together wrongly. */
const LOCK_KINDS = { connectorToken: 4 } as const;

/** Takes the token lock of a connector's environment (`key` = "<connector id>:<environment>") until `tx` ends: held only while the cached token is read or a request for one is claimed, never while the provider is asked. */
export async function connectorTokenLock(tx: Tx, key: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${LOCK_KINDS.connectorToken}::int, hashtext(${key}))`);
}

/** Takes lock `name` until `tx` commits or rolls back; a second taker waits. */
export async function xactLock(tx: Tx, name: LockName): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${LOCKS[name]})`);
}
