import { eq, sql } from "drizzle-orm";
import type { Tx } from "../../kernel/db";
import { type SpaceRole, spaceMembers, spaces } from "../../modules/spaces";
import { users } from "../../modules/users";
import { seedRoster } from "./reports";
import { DEFAULT_PEOPLE } from "./users";

/** The roles the first Superadmin gets in the local space (a Superadmin opens every space anyway; this lists them as its admin). */
export const LOCAL_ROLES: readonly SpaceRole[] = ["space_admin"];
/** The default maker's and approver's stable membership keys, independent of the names shown on the Roles page. */
export const PEOPLE_ROLES: Record<(typeof DEFAULT_PEOPLE)[number]["username"], readonly SpaceRole[]> = {
  maker: ["maker"],
  approver: ["checker"],
};

/**
 * A minimal local stack (`bun src/db/seed/cli.ts local`, root `db:seed:local`): one space, Demo (code `demo`), with the
 * user named by LOCAL_ADMIN_USERNAME (else SEED_SUPERADMIN_USERNAME) as its space admin. The default maker and approver
 * (the user seeder, when their password keys are set) get their roles there (PEOPLE_ROLES). Idempotent: a second run
 * finds the space, the users and the memberships and adds no row twice.
 */
export async function seedLocal(db: { transaction: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T> }, env: Record<string, string | undefined>) {
  const username = (env.LOCAL_ADMIN_USERNAME ?? env.SEED_SUPERADMIN_USERNAME)?.trim();
  if (!username) throw new Error("seed local needs LOCAL_ADMIN_USERNAME or SEED_SUPERADMIN_USERNAME (the user who becomes the space's admin).");
  return db.transaction(async (tx) => {
    const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.username, username)).limit(1);
    if (!user) throw new Error("seed local: the admin username names no user; run the system seed first.");
    await tx.insert(spaces).values({ id: Bun.randomUUIDv7(), code: "demo", name: "Demo" }).onConflictDoNothing();
    const [space] = await tx.select({ id: spaces.id }).from(spaces).where(sql`lower(${spaces.code}) = 'demo'`).limit(1);
    await tx.insert(spaceMembers).values(LOCAL_ROLES.map((role) => ({ spaceId: space!.id, userId: user.id, role }))).onConflictDoNothing();
    for (const p of DEFAULT_PEOPLE) {
      const [person] = await tx.select({ id: users.id }).from(users).where(sql`lower(${users.username}) = ${p.username}`).limit(1);
      if (person) await tx.insert(spaceMembers).values(PEOPLE_ROLES[p.username].map((role) => ({ spaceId: space!.id, userId: person.id, role }))).onConflictDoNothing();
    }
    if (env.NODE_ENV !== "production" && process.env.NODE_ENV !== "production") await seedRoster(tx, space!.id, user.id);
    return { spaceId: space!.id };
  });
}
