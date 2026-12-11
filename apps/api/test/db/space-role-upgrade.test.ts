import { afterEach, beforeEach, expect, it } from "bun:test";
import type { SQL } from "bun";
import { drizzle } from "drizzle-orm/bun-sql";
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "../../src/db/migrate";
import { seedSystem } from "../../src/db/seed/system";
import { migrationSchema } from "../helpers/migration-schema";

const DIR = join(import.meta.dir, "../../drizzle");
const UPGRADE = "0019_dynamic_space_roles.sql";
const LEGACY_FILES = (await readdir(DIR)).filter((file) => file.endsWith(".sql") && file < UPGRADE);
let isolated: Awaited<ReturnType<typeof migrationSchema>>;

beforeEach(async () => {
  isolated = await migrationSchema();
  const legacyDir = await mkdtemp(join(tmpdir(), "legacy-space-roles-"));
  try {
    await Promise.all(LEGACY_FILES.map((file) => copyFile(join(DIR, file), join(legacyDir, file))));
    await migrate(isolated.db, legacyDir);
  } finally {
    await rm(legacyDir, { recursive: true, force: true });
  }
});
afterEach(async () => isolated.close());

async function legacySpace(db: SQL, role = "checker") {
  const id = Bun.randomUUIDv7();
  const emptyId = Bun.randomUUIDv7();
  const userId = Bun.randomUUIDv7();
  await db`insert into spaces (id, code, name) values (${id}, 'pilot', 'Pilot'), (${emptyId}, 'empty', 'Empty')`;
  await db`insert into users (id, username, email, name) values (${userId}, 'one', 'one@example.test', 'One')`;
  await db`insert into space_members (space_id, user_id, role) values (${id}, ${userId}, ${role})`;
  return { id, userId };
}

function preserved(db: SQL, customizedId: string) {
  return Promise.all([
    db`select * from space_members order by space_id, user_id, role`,
    db`select to_jsonb(v) as snapshot from workflow_versions v union all select to_jsonb(r) from approval_requests r order by snapshot`,
    db`select id, name, locked, created_at from roles where id = ${customizedId}`,
  ]).then(([memberships, workflowSnapshots, customizedRole]) => ({ memberships, workflowSnapshots, customizedRole }));
}

async function seedSnapshot(db: SQL) {
  return Promise.all([
    db`select * from roles order by id`,
    db`select * from role_permissions order by role_id, permission`,
    db`select * from permissions order by position, name`,
    db`select * from space_members order by space_id, user_id, role`,
  ]);
}

it("upgrades populated spaces, keeps edits and snapshots, and adds only the compatibility grant", async () => {
  const { db } = isolated;
  const { id, userId } = await legacySpace(db);
  const customizedId = Bun.randomUUIDv7();
  const otherRoleId = Bun.randomUUIDv7();
  const workflowId = Bun.randomUUIDv7();
  const versionId = Bun.randomUUIDv7();
  const chain = { name: "Review", levels: [{ name: "Check", groups: [{ roles: ["space:checker"], users: [], need: { kind: "any" } }] }] };
  await db`insert into roles (id, name) values (${customizedId}, 'sPaCe AdMiN'), (${otherRoleId}, 'Space admin (2)')`;
  await db`insert into permissions (name, position) values ('space.view', 0), ('space.manage', 1), ('audit.view', 83)`;
  await db`insert into role_permissions (role_id, permission) values (${customizedId}, 'space.manage'), (${otherRoleId}, 'audit.view')`;
  await db`insert into user_roles (user_id, role_id) values (${userId}, ${customizedId})`;
  await db`insert into workflows (id, name) values (${workflowId}, 'Review')`;
  await db`insert into workflow_versions (id, workflow_id, version, status, spec) values (${versionId}, ${workflowId}, 1, 'published', ${JSON.stringify(chain)}::jsonb)`;
  await db`insert into approval_requests (id, module, kind, subject_id, label, workflow_id, workflow_version_id, workflow_name, rule_name, chain)
    values (${Bun.randomUUIDv7()}, 'projects', 'archive', ${id}, 'Example', ${workflowId}, ${versionId}, 'Review', 'Rule', ${JSON.stringify(chain)}::jsonb)`;
  const before = await preserved(db, customizedId);

  expect(await migrate(db)).toContain(UPGRADE);
  const roleRows: { id: string; key: string; name: string; permissions: string[] }[] = await db`
    select r.id, r.key, r.name, array(select permission from role_permissions where role_id = r.id order by permission) as permissions from roles r`;
  const after = { ...await preserved(db, customizedId), rolesByKey: Object.fromEntries(roleRows.map((role) => [role.key, role])) };
  expect(after.memberships).toEqual(before.memberships);
  expect(after.workflowSnapshots).toEqual(before.workflowSnapshots);
  expect(after.customizedRole).toEqual(before.customizedRole);
  expect(after.rolesByKey.space_admin!.permissions).toEqual(["member.manage"]);
  expect(after.rolesByKey.space_admin!.name).toBe("Space admin (3)");
  expect(after.rolesByKey.maker).toMatchObject({ name: "Space maker", permissions: [] });
  expect(after.rolesByKey.checker).toMatchObject({ name: "Space checker", permissions: [] });
  expect(after.rolesByKey.viewer).toMatchObject({ name: "Space viewer", permissions: [] });
  expect(after.rolesByKey[customizedId]!.permissions).toEqual(["member.manage", "space.manage"]);
  expect(after.rolesByKey[otherRoleId]!.permissions).toEqual(["audit.view"]);
  expect(await db`select user_id, role_id from user_roles`).toEqual([{ user_id: userId, role_id: customizedId }]);
  expect(await db`select m.* from space_members m join spaces s on s.id = m.space_id where s.code = 'empty'`).toEqual([]);
  const migrated = await seedSnapshot(db);
  expect(await migrate(db)).toEqual([]);
  expect(await seedSnapshot(db)).toEqual(migrated);
});

it("cannot assign a missing key, delete a referenced role or change a role key", async () => {
  const { db } = isolated;
  const { id, userId } = await legacySpace(db);
  await migrate(db);
  const missing = await db`insert into space_members (space_id, user_id, role) values (${id}, ${userId}, 'unknown')`.catch((error: Error) => error);
  expect(String(missing)).toContain("space_members_role_fkey");
  const remove = await db`delete from roles where key = 'checker'`.catch((error: Error) => error);
  expect(String(remove)).toContain("space_members_role_fkey");
  const change = await db`update roles set key = 'new_viewer' where key = 'viewer'`.catch((error: Error) => error);
  expect(String(change)).toContain("role keys are immutable");
});

it("preserves renamed and deleted presets and edited grants on a repeat system seed", async () => {
  const { db } = isolated;
  const owner = Bun.randomUUIDv7();
  const renamed = Bun.randomUUIDv7();
  await db`insert into roles (id, name, locked) values (${owner}, 'Superadmin', true), (${renamed}, 'Renamed Admin', false)`;
  await migrate(db);
  await db`update roles set name = 'Renamed space admin' where key = 'space_admin'`;
  await db`delete from role_permissions using roles where roles.key = 'space_admin' and roles.id = role_permissions.role_id`;
  const system = drizzle({ client: db });
  await seedSystem(system, {});
  const after = await seedSnapshot(db);
  expect(after[0].map((row: { name: string }) => row.name).sort()).toEqual(["Renamed Admin", "Renamed space admin", "Space checker", "Space maker", "Space viewer", "Superadmin"]);
  expect(after[1].some((row: { role_id: string }) => row.role_id === renamed)).toBe(false);
  expect(await db`select p.permission from role_permissions p join roles r on p.role_id = r.id where r.key = 'space_admin'`).toEqual([]);
  expect(await migrate(db)).toEqual([]);
  await seedSystem(system, {});
  expect(await seedSnapshot(db)).toEqual(after);
});

it("keeps every custom permission when an existing catalog is at capacity", async () => {
  const { db } = isolated;
  await db`insert into permissions (name, position) select 'audit.custom_' || n, n from generate_series(1, 500) n`;
  const before = await db`select * from permissions order by position`;
  expect(await migrate(db)).toContain(UPGRADE);
  expect(await db`select * from permissions order by position`).toEqual([...before, { name: "member.manage", position: 501 }]);
});

it("fails the migration with a repairable diagnostic and keeps an unknown legacy membership", async () => {
  const { db } = isolated;
  await db`alter table space_members drop constraint space_members_role_check`;
  await legacySpace(db, "orphaned");
  const error = await migrate(db).catch((error: Error) => error);
  expect(String(error)).toContain('Unknown space membership role key "orphaned"');
  expect(await db`select role from space_members`).toEqual([{ role: "orphaned" }]);
  expect(await db`select name from schema_migrations where name = ${UPGRADE}`).toEqual([]);
});
