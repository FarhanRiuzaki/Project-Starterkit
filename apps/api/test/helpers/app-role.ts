// Tests as the app role: the test database connects as a superuser, which skips every row level security policy and
// every grant, so a test that doesn't switch roles passes whatever the policy or grant says.
import { sql } from "drizzle-orm";
import { date, integer, pgTable, text, uuid } from "drizzle-orm/pg-core";
import type { Tx } from "../../src/kernel/db";

/**
 * Switches `tx`, until it ends, to `app_probe` (NOLOGIN, no BYPASSRLS, DML on every table of the current schema and of
 * pgboss, EXECUTE on ensure_month_partitions, as db:migrate grants APP_DB_ROLE), creating it when missing. Temp tables get no grant from here: a test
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
  execute format('grant execute on function %I.ensure_month_partitions(regclass, date, int) to app_probe', current_schema());
  if exists (select 1 from pg_namespace where nspname = 'pgboss') then
    grant usage on schema pgboss to app_probe;
    grant select, insert, update, delete on all tables in schema pgboss to app_probe;
    grant usage, select on all sequences in schema pgboss to app_probe;
  end if;
end
$$`));
  await tx.execute(sql`set local role app_probe`);
}

/**
 * A space-owned table for policy tests, as a test creates it in pg_temp (`create temp table probe …`); declared here
 * because src/ allows tables only in a module's schema.ts and queries only through the builder.
 */
export const probe = pgTable("probe", { spaceId: uuid("space_id").notNull(), ref: text("ref").notNull() });

/** A second space-owned table for the index test (`create temp table probe_ix …`), declared here for the same reason. */
export const probeIx = pgTable("probe_ix", { spaceId: uuid("space_id").notNull(), x: integer("x").notNull() });

/**
 * A space-owned table partitioned by month of business_date (`part_probe`, created and dropped by
 * kernel/tests/integration/partitions.test.ts), declared here for the same reason.
 */
export const partProbe = pgTable("part_probe", { spaceId: uuid("space_id").notNull(), ref: text("ref").notNull(), businessDate: date("business_date").notNull() });
