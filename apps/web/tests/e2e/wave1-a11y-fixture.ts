import { execFileSync } from "node:child_process";

/** Only the disposable E2E database. A killed process cannot run finally: the next run's reset/beforeAll cleans it.
 * Also a SQL-free CLI for the manual AT script: E2E_DB=... bun .../wave1-a11y-fixture.ts capped|clean.
 */
export function fixtureSql(statement: string) {
  if (!URL.parse(process.env.E2E_DB ?? "")?.pathname.endsWith("_e2e")) throw new Error("W2-7 fixture requires an isolated _e2e database");
  execFileSync("bun", ["-e", "const db = new Bun.SQL(process.env.E2E_DB); await db.unsafe(process.env.W27_SQL); await db.close();"], { env: { ...process.env, W27_SQL: statement } });
}
export const cleanCapped = () => fixtureSql("delete from approval_requests where subject_id like 'w27-%'");
export function seedCapped() {
  cleanCapped();
  fixtureSql(`insert into approval_requests (id,module,kind,subject_id,label,requested_by,requested_at,workflow_name,rule_name,chain)
    select gen_random_uuid(),'projects','archive','w27-' || i,'W27 older ' || i,s.id,timestamptz '2020-01-01' + i * interval '1 second','Fixture','Otherwise',
    jsonb_build_array(jsonb_build_object('name','','groups',jsonb_build_array(jsonb_build_object('roles','[]'::jsonb,'users',jsonb_build_array(s.id),'need',jsonb_build_object('kind','any')))))
    from generate_series(1,501) i, (select id from users where username='superadmin') s`);
}
if (import.meta.main) {
  const command = process.argv[2];
  if (command === "capped") seedCapped();
  else if (command === "clean") cleanCapped();
  else throw new Error("Use capped or clean");
}
