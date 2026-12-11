import { expect, it } from "bun:test";
import { drizzle } from "drizzle-orm/bun-sql";
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "../../src/db/migrate";
import { seedSystem } from "../../src/db/seed/system";
import { migrationSchema } from "../helpers/migration-schema";

const dir = join(import.meta.dir, "../../drizzle");
const reportTables = ["report_files", "report_templates", "report_versions", "report_work_rows"];
for (const populated of [false, true]) {
  it(`installs all four forced-RLS tables on a ${populated ? "populated pre-report" : "fresh"} schema`, async () => {
    const isolated = await migrationSchema();
    const legacy = await mkdtemp(join(tmpdir(), "report-upgrade-"));
    const { db, schema } = isolated;
    try {
      if (populated) {
        const files = (await readdir(dir)).filter(f => f.endsWith(".sql") && f < "0021");
        await Promise.all(files.map(f => copyFile(join(dir, f), join(legacy, f))));
        await migrate(db, legacy);
        const userId = Bun.randomUUIDv7(), spaceId = Bun.randomUUIDv7();
        await db`insert into users(id,username,email,name) values (${userId},'roster','roster@example.test','Roster')`;
        await db`insert into spaces(id,name,code) values (${spaceId},'Pilot','pilot')`;
        await db`insert into space_members(space_id,user_id,role) values (${spaceId},${userId},'maker')`;
        await db`update roles set name = 'Custom makers' where key = 'maker'`;
      }
      const snapshot = () => Promise.all([
        db`select * from space_members order by space_id,user_id,role`,
        db`select r.key,r.name,p.permission from roles r left join role_permissions p on p.role_id=r.id where r.key='maker'`,
      ]);
      const before = populated ? await snapshot() : null;
      expect(await migrate(db)).toContain("0022_reports_rls.sql");
      expect(await db`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
        where n.nspname=${schema} and c.relname in ${db(reportTables)} and c.relrowsecurity and c.relforcerowsecurity order by c.relname`)
        .toEqual(reportTables.map(relname => ({ relname })));
      await seedSystem(drizzle({ client: db }), {});
      if (before) expect(await snapshot()).toEqual(before);
      expect(await db`select p.permission from role_permissions p inner join roles r on r.id=p.role_id where not r.locked and p.permission like 'report.%'`).toEqual([]);
      expect(await db`select name from permissions where name like 'report.%'`).toHaveLength(7);
      expect(await db`select * from report_templates`).toEqual([]);
      expect(await migrate(db)).toEqual([]);
    } finally {
      await isolated.close();
      await rm(legacy, { recursive: true, force: true });
    }
  });
}
