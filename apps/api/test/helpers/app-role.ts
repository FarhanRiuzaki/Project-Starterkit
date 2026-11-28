// Tests as the app role: the test database connects as a superuser, which skips every row level security policy and
// every grant, so a test that doesn't switch roles passes whatever the policy or grant says.
import { sql } from "drizzle-orm";
import type { Tx } from "../../src/kernel/db";

/**
 * Switches `tx`, until it ends, to `app_probe` (NOLOGIN, no BYPASSRLS, DML on every table of the current schema and of
 * pgboss, as db:migrate grants APP_DB_ROLE), creating it when missing. Temp tables get no grant from here: a test
 * grants on its own.
 */
export async function asAppRole(tx: Tx): Promise<void> {
  await tx.execute(sql.raw(`do $$
begin
  begin
    create role app_probe nologin nosuperuser nobypassrls;
  exception when duplicate_object or unique_violation then null; -- another test file made it first
  end;
  alter role app_probe nologin nosuperuser nobypassrls;
  execute format('grant usage on schema %I to app_probe', current_schema());
  execute format('grant select, insert, update, delete on all tables in schema %I to app_probe', current_schema());
  if exists (select 1 from pg_namespace where nspname = 'pgboss') then
    grant usage on schema pgboss to app_probe;
    grant select, insert, update, delete on all tables in schema pgboss to app_probe;
    grant usage, select on all sequences in schema pgboss to app_probe;
  end if;
end
$$`));
  await tx.execute(sql`set local role app_probe`);
}
