-- Row level security for the tables that hold global and space rows alike (approval_requests, approval_decisions):
-- a row with space_id null (a global request) is seen and written in any transaction, as before; a row with a
-- space_id only in a transaction whose withSpace scope holds that space (space_visible, drizzle/0007_space_rls.sql),
-- for USING and WITH CHECK. One table keeps both, so the inbox pages global and space requests together; the app
-- still checks who may see a global request (its trigger's view permission). boundaries.test.ts (8) names these
-- tables in GLOBAL_OR_SPACE and wants exactly this one policy on them. Written to inline like space_visible.
create function space_or_global(space_id uuid) returns boolean language sql stable as $$
  select space_id is null or space_visible(space_id)
$$;
--> statement-breakpoint
alter table approval_requests enable row level security;
--> statement-breakpoint
alter table approval_requests force row level security;
--> statement-breakpoint
create policy approval_requests_space_or_global on approval_requests using (space_or_global(space_id)) with check (space_or_global(space_id));
--> statement-breakpoint
alter table approval_decisions enable row level security;
--> statement-breakpoint
alter table approval_decisions force row level security;
--> statement-breakpoint
create policy approval_decisions_space_or_global on approval_decisions using (space_or_global(space_id)) with check (space_or_global(space_id));
