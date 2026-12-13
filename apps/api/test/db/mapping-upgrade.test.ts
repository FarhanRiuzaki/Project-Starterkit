import { expect, it } from "bun:test";
import { createCipheriv, randomBytes } from "node:crypto";
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/bun-sql";
import { migrate } from "../../src/db/migrate";
import { seedSystem } from "../../src/db/seed/system";
import { encryptSecret } from "../../src/kernel/crypto";
import { encryptionKey } from "../../src/kernel/config";
import { asAppRole } from "../helpers/app-role";
import { migrationSchema } from "../helpers/migration-schema";

it("preserves populated 0025 data and v1/v2 global evidence across 0026–0028 without editable-role grants", async () => {
  const isolated = await migrationSchema(),
    legacy = await mkdtemp(join(tmpdir(), "mapping-upgrade-"));
  const { db, schema } = isolated;
  try {
    const dir = join(import.meta.dir, "../../drizzle");
    await Promise.all(
      (await readdir(dir))
        .filter((n) => n.endsWith(".sql") && n < "0026")
        .map((n) => copyFile(join(dir, n), join(legacy, n))),
    );
    await migrate(db, legacy);
    const user = crypto.randomUUID(),
      space = crypto.randomUUID(),
      template = crypto.randomUUID(),
      version = crypto.randomUUID();
    const connector = crypto.randomUUID(),
      role = crypto.randomUUID();
    await db`insert into users(id,username,email,name) values(${user},'upgrade','upgrade@example.test','Upgrade')`;
    await db`insert into spaces(id,name,code) values(${space},'Upgrade','upgrade')`;
    await db`insert into roles(id,key,name) values(${role},'upgrade','Customized operators')`;
    await db`insert into permissions(name,position) values('integration.view',1),('integration.debug',2) on conflict do nothing`;
    await db`insert into role_permissions(role_id,permission) values(${role},'integration.view'),(${role},'integration.debug')`;
    await db`insert into user_roles(user_id,role_id) values(${user},${role})`;
    await db`insert into space_members(space_id,user_id,role) values(${space},${user},'upgrade')`;
    await db`insert into projects(id,name) values(${crypto.randomUUID()},'Existing global project')`;
    await db`insert into report_templates(id,space_id,name,dataset_key,dataset_version) values(${template},${space},'Roster','spaces.members',1)`;
    await db`insert into report_versions(id,space_id,template_id,version,status,spec,spec_hash,maker)
      values(${version},${space},${template},1,'active','{}',${"a".repeat(64)},${user})`;
    await db`insert into report_files(id,space_id,requester_id,version_id,version_snapshot,dataset_key,dataset_version,policy_version,policy_context,masking,parameters,state,idempotency_key,attempt,bytes,relative_path,checksum,expires_at)
      values(${crypto.randomUUID()},${space},${user},${version},'{}','spaces.members',1,1,'{}','masked','{}','ready','legacy',${crypto.randomUUID()},105,'existing.report',${"b".repeat(64)},now()+interval '7 days')`;
    await db`insert into report_storage_binding(volume_id) values(${crypto.randomUUID()})`;
    await db`insert into connectors(id,name) values(${connector},'Reviewed global provider')`;
    await db`insert into connector_versions(id,connector_id,version,status,spec,maker_id,decided_by,decided_at,review_comment)
      values(${crypto.randomUUID()},${connector},1,'published','{"operations":[]}',${user},${user},now(),'Existing review')`;
    const full = JSON.stringify({
      request: {
        method: "POST",
        url: "https://provider.example.test/send",
        headers: {},
        json: '{"account":"synthetic"}',
        body: null,
      },
      response: null,
    });
    const ids = [crypto.randomUUID(), crypto.randomUUID()];
    for (const [i, id] of ids.entries()) {
      const iv = randomBytes(12),
        cipher = createCipheriv(
          "aes-256-gcm",
          Buffer.from(encryptionKey(), "base64"),
          iv,
        );
      const ct = Buffer.concat([cipher.update(full, "utf8"), cipher.final()]);
      const encrypted =
        i === 0
          ? `v1:${iv.toString("base64url")}:${cipher.getAuthTag().toString("base64url")}:${ct.toString("base64url")}`
          : encryptSecret(full, `connector_call:${id}`);
      await db`insert into connector_calls(id,connector_id,connector_name,connector_version,environment,operation_key,method,host,path,started_at,duration_ms,outcome,request_masked,full_enc,origin)
        values(${id},${connector},'Reviewed global provider',1,'dev','send','POST','provider.example.test','/send',now(),1,'ok','{"account":"••••"}',${encrypted},'{"module":"legacy","kind":"send","refId":null,"label":"Legacy","href":null}')`;
    }
    const tables = [
      "users",
      "spaces",
      "roles",
      "role_permissions",
      "user_roles",
      "space_members",
      "projects",
      "report_templates",
      "report_versions",
      "report_files",
      "report_storage_binding",
      "connectors",
      "connector_versions",
      "connector_calls",
    ];
    const columns = new Map<string, string>();
    const snapshots = new Map<string, unknown>();
    for (const table of tables) {
      const cols =
        await db`select column_name from information_schema.columns where table_schema=${schema} and table_name=${table} order by ordinal_position`;
      const projection = cols.map((c: { column_name: string }) => '"' + c.column_name + '"').join(",");
      columns.set(table, projection);
      snapshots.set(
        table,
        await db.unsafe(`select ${projection} from "${table}" order by 1`),
      );
    }
    expect(await migrate(db)).toEqual([
      "0026_space_connector_bindings.sql",
      "0027_mappings.sql",
      "0028_mapping_execution_recovery.sql",
      "0029_report_configurations.sql",
    ]);
    for (const table of tables)
      expect(
        await db.unsafe(
          `select ${columns.get(table)} from "${table}" order by 1`,
        ),
      ).toEqual(snapshots.get(table));
    expect(
      await db`select space_id,mapping_id,mapping_version_id,execution_id from connector_calls`,
    ).toEqual(
      ids.map(() => ({
        space_id: null,
        mapping_id: null,
        mapping_version_id: null,
        execution_id: null,
      })),
    );
    await seedSystem(drizzle({ client: db }), {});
    expect(
      await db`select permission from role_permissions where role_id=${role} order by permission`,
    ).toEqual([
      { permission: "integration.debug" },
      { permission: "integration.view" },
    ]);
    expect(
      await db`select rp.permission from role_permissions rp join roles r on r.id=rp.role_id where rp.permission like 'mapping.%' and r.name <> 'Superadmin'`,
    ).toEqual([]);
    expect(
      await db`select name from permissions where name like 'mapping.%'`,
    ).toHaveLength(4);
    expect(await db`select * from space_members`).toEqual(
      snapshots.get("space_members"),
    );
    await drizzle({ client: db }).transaction(async (tx) => {
      await asAppRole(tx);
      expect(
        await tx.execute(
          (await import("drizzle-orm")).sql`select id from connector_calls`,
        ),
      ).toHaveLength(2);
    });
    const child = Bun.spawn(
      [
        process.execPath,
        "--no-env-file",
        "test/helpers/mapping-upgrade-probe.ts",
        schema,
        user,
        ...ids,
      ],
      {
        env: { ...process.env, DB_POOL_MAX: "1" },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const [out, err, exit] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    expect({ exit, err, out }).toEqual({
      exit: 0,
      err: "",
      out: "legacy list/facets/detail/full reveal preserved under app role\n",
    });
    expect(await migrate(db)).toEqual([]);
  } finally {
    await isolated.close();
    await rm(legacy, { recursive: true, force: true });
  }
}, 30000);
