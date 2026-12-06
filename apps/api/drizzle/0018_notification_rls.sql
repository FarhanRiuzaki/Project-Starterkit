-- Notification ledger and inbox hold global and space records. Personal visibility also requires recipient and domain checks.
alter table notification_events enable row level security;
--> statement-breakpoint
alter table notification_events force row level security;
--> statement-breakpoint
create policy notification_events_space_or_global on notification_events using (space_or_global(space_id)) with check (space_or_global(space_id));
--> statement-breakpoint
alter table notification_items enable row level security;
--> statement-breakpoint
alter table notification_items force row level security;
--> statement-breakpoint
create policy notification_items_space_or_global on notification_items using (space_or_global(space_id)) with check (space_or_global(space_id));
--> statement-breakpoint
alter table notification_deliveries enable row level security;
--> statement-breakpoint
alter table notification_deliveries force row level security;
--> statement-breakpoint
create policy notification_deliveries_space_or_global on notification_deliveries using (space_or_global(space_id)) with check (space_or_global(space_id));
--> statement-breakpoint
alter table notification_attempts enable row level security;
--> statement-breakpoint
alter table notification_attempts force row level security;
--> statement-breakpoint
create policy notification_attempts_space_or_global on notification_attempts using (space_or_global(space_id)) with check (space_or_global(space_id));
--> statement-breakpoint
-- Invoker rights: a child cannot borrow another space's event or delivery through a global row.
create function notification_scope_check() returns trigger language plpgsql as $$
declare parent_scope uuid; found_parent boolean;
begin
  if TG_TABLE_NAME = 'notification_attempts' then
    select space_id, true into parent_scope, found_parent from notification_deliveries where id = NEW.delivery_id;
  else
    select space_id, true into parent_scope, found_parent from notification_events where id = NEW.event_id;
  end if;
  if found_parent is distinct from true or parent_scope is distinct from NEW.space_id then
    raise exception 'Notification scope mismatch' using errcode = '23514';
  end if;
  return NEW;
end $$;
--> statement-breakpoint
create trigger notification_items_scope before insert or update on notification_items for each row execute function notification_scope_check();
--> statement-breakpoint
create trigger notification_deliveries_scope before insert or update on notification_deliveries for each row execute function notification_scope_check();
--> statement-breakpoint
create trigger notification_attempts_scope before insert or update on notification_attempts for each row execute function notification_scope_check();
