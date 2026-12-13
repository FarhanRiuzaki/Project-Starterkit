import { expect, it } from "bun:test";
import { drizzle } from "drizzle-orm/bun-sql";
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "../../src/db/migrate";
import { seedSystem } from "../../src/db/seed/system";
import { migrationSchema } from "../helpers/migration-schema";

const dir = join(import.meta.dir, "../../drizzle");
const reportTables = ["report_configurations", "report_destinations", "report_files", "report_sends", "report_templates", "report_versions", "report_work_rows"];
for (const populated of [false, true]) {
  it(`installs all seven forced-RLS tables on a ${populated ? "populated pre-report" : "fresh"} schema`, async () => {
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
      expect(await migrate(db)).toContain("0024_report_delivery.sql");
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

it("preserves an existing ready file, customized membership and historical snapshots across the delivery upgrade", async () => {
  const isolated = await migrationSchema(), legacy = await mkdtemp(join(tmpdir(), "report-delivery-upgrade-"));
  const { db } = isolated;
  try {
    const names = (await readdir(dir)).filter(n => n.endsWith(".sql") && n < "0024");
    await Promise.all(names.map(n => copyFile(join(dir, n), join(legacy, n))));
    await migrate(db, legacy);
    const user = crypto.randomUUID(), space = crypto.randomUUID(), template = crypto.randomUUID();
    const version = crypto.randomUUID(), file = crypto.randomUUID(), attempt = crypto.randomUUID();
    await db`insert into users(id,username,email,name) values (${user},'owner','owner@example.test','Owner')`;
    await db`insert into spaces(id,name,code) values (${space},'Pilot','pilot')`;
    await db`insert into space_members(space_id,user_id,role) values (${space},${user},'maker')`;
    await db`update roles set name='Pilot makers' where key='maker'`;
    const { defaultReportSpec } = await import("@starterkit/shared/report-spec");
    const { specHash } = await import("../../src/kernel/versions");
    const spec = defaultReportSpec({ key: "spaces.members", version: 1 });
    const hash = specHash(spec), path = [space, file, attempt, "done"].join(".");
    const snapshot = { id: version, templateId: template, version: 1, revision: 1, spec, specHash: hash };
    await db`insert into report_templates(id,space_id,name,dataset_key,dataset_version) values(${template},${space},'Roster','spaces.members',1)`;
    await db`insert into report_versions(id,space_id,template_id,version,status,spec,spec_hash,maker)
      values(${version},${space},${template},1,'active',to_jsonb(${JSON.stringify(spec)}::text),${hash},${user})`;
    await db`insert into report_files(id,space_id,requester_id,version_id,version_snapshot,dataset_key,dataset_version,policy_version,
      policy_context,masking,parameters,state,idempotency_key,attempt,bytes,relative_path,checksum,expires_at)
      values(${file},${space},${user},${version},to_jsonb(${JSON.stringify(snapshot)}::text),'spaces.members',1,1,
      to_jsonb('{"name":"Roster"}'::text),'masked','{}','ready','existing',${attempt},105,${path},${"a".repeat(64)},now()+interval '7 days')`;
    const existing = () => Promise.all([db`select * from report_files`, db`select * from report_templates`, db`select * from report_versions`,
      db`select * from space_members`, db`select * from roles where key='maker'`]);
    const [priorFiles, ...priorRows] = await existing();
    // Later feature migrations may follow the delivery upgrade on the way to the current schema.
    expect((await migrate(db)).slice(0, 2)).toEqual(["0024_report_delivery.sql", "0025_report_storage_binding.sql"]);
    const [files, ...otherRows] = await existing();
    expect(files).toEqual(priorFiles.map((row: Record<string, unknown>) => ({ ...row, parameters_enc: null })));
    expect(otherRows).toEqual(priorRows);
    expect(await db`select count(*)::int as saved from report_configurations`).toEqual([{ saved: 0 }]);
    expect(await db`select count(*)::int as sends from report_sends`).toEqual([{ sends: 0 }]);
    expect(await db`select * from report_storage_binding`).toEqual([]);
    expect(await migrate(db)).toEqual([]);
  } finally { await isolated.close(); await rm(legacy, { recursive: true, force: true }); }
});
