import type { Tx } from "../../kernel/db";
import { seedPermissions } from "./permissions";
import { seedRoles } from "./roles";
import { seedUsers } from "./users";

/**
 * The data every install needs, idempotent, in one transaction: the permission seeder (permissions.ts), the role
 * seeder (roles.ts: Superadmin, Admin, Viewer, Maker, Approver), then the user seeder (users.ts: the first Superadmin from
 * SEED_SUPERADMIN_*, the default maker and approver from SEED_MAKER_PASSWORD / SEED_APPROVER_PASSWORD).
 */
export async function seedSystem(db: Tx, env: Record<string, string | undefined>): Promise<void> {
  await db.transaction(async (tx) => {
    await seedPermissions(tx);
    await seedRoles(tx);
    await seedUsers(tx, env);
  });
}
