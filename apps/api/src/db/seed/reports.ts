import { eq, sql } from "drizzle-orm";
import { defaultReportSpec } from "@starterkit/shared/report-spec";
import type { Tx } from "../../kernel/db";
import { specHash } from "../../kernel/versions";
import { roles, rolePermissions } from "../../modules/rbac";
import { reportTemplates, reportVersions } from "../../modules/reports";
import { spaceMembers, spaceMembersDataset, spaces, withSpace } from "../../modules/spaces";
import { users } from "../../modules/users";

export const DEMO_REPORT_ROLE = "demo_report_editor";
const TEMPLATE_ID = "d05d4dc8-343c-4f5c-bbaf-8514b8643a42";

/** CLI demo runs may encounter an existing Demo space with edited memberships. Only a new space needs its first manager. */
export async function seedDemoRoster(db: Tx): Promise<void> {
  if (process.env.NODE_ENV === "production") throw new Error("The report demo is refused in production.");
  await db.transaction(async tx => {
    const [owner] = await tx.select({ id: users.id }).from(users).where(eq(users.username, "superadmin"));
    if (!owner) throw new Error("The report demo needs the demo Superadmin account.");
    const [created] = await tx.insert(spaces).values({ id: Bun.randomUUIDv7(), code: "demo", name: "Demo" }).onConflictDoNothing().returning();
    const [space] = created ? [created] : await tx.select().from(spaces).where(sql`lower(${spaces.code}) = 'demo'`);
    if (created) await tx.insert(spaceMembers).values({ spaceId: created.id, userId: owner.id, role: "space_admin" });
    await seedRoster(tx, space!.id, owner.id);
  });
}

/** One explicit local fixture. Stable identity preserves renamed/archived templates and custom role grants. */
export async function seedRoster(tx: Tx, spaceId: string, ownerId: string): Promise<void> {
  const [role] = await tx.insert(roles).values({ id: Bun.randomUUIDv7(), key: DEMO_REPORT_ROLE, name: "Demo report editor" })
    .onConflictDoNothing().returning();
  if (role) {
    await tx.insert(rolePermissions).values(["report.view", "report.edit", "report.generate", "report.download"].map(permission => ({ permission, roleId: role.id })));
    const [maker] = await tx.select({ id: users.id }).from(users).where(eq(users.username, "maker"));
    await tx.insert(spaceMembers).values({ spaceId, userId: maker?.id ?? ownerId, role: role.key }).onConflictDoNothing();
  }
  await withSpace({ spaceIds: [spaceId], userId: ownerId }, async scoped => {
    const spec = defaultReportSpec(spaceMembersDataset);
    const [t] = await scoped.insert(reportTemplates).values({ id: TEMPLATE_ID, spaceId, name: "Space roster",
      datasetKey: spec.dataset.key, datasetVersion: spec.dataset.version }).onConflictDoNothing().returning();
    if (t) await scoped.insert(reportVersions).values({ id: Bun.randomUUIDv7(), spaceId, templateId: t.id, version: 1, status: "active",
      activatedAt: new Date(), maker: ownerId, spec, specHash: specHash(spec) });
  }, tx);
}
