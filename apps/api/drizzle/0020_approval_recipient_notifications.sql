CREATE TABLE "approval_recipient_notifications" (
	"request_id" uuid NOT NULL,
	"space_id" uuid,
	"level" smallint NOT NULL,
	"recipient_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	CONSTRAINT "approval_recipient_notifications_request_id_level_recipient_id_pk" PRIMARY KEY("request_id","level","recipient_id")
);
--> statement-breakpoint
ALTER TABLE "approval_recipient_notifications" ADD CONSTRAINT "approval_recipient_notifications_request_id_approval_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "approval_requests"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_recipient_notifications" ADD CONSTRAINT "approval_recipient_notifications_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_recipient_notifications" ADD CONSTRAINT "approval_recipient_notifications_recipient_id_users_id_fk" FOREIGN KEY ("recipient_id") REFERENCES "users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_recipient_notifications" ADD CONSTRAINT "approval_recipient_notifications_event_id_notification_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "notification_events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "approval_recipient_event" ON "approval_recipient_notifications" USING btree ("event_id");
--> statement-breakpoint
ALTER TABLE approval_recipient_notifications ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE approval_recipient_notifications FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY approval_recipient_space_or_global ON approval_recipient_notifications
  USING (space_or_global(space_id)) WITH CHECK (space_or_global(space_id));
--> statement-breakpoint
-- Invoker rights also prevent a global bridge from borrowing a request or event in an invisible space.
CREATE FUNCTION approval_recipient_scope_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM approval_requests r JOIN notification_events e ON e.subject_id = r.id
    WHERE r.id = NEW.request_id AND e.id = NEW.event_id AND e.type = 'approval.action_required'
      AND r.space_id IS NOT DISTINCT FROM NEW.space_id AND e.space_id IS NOT DISTINCT FROM NEW.space_id
      AND e.recipient_ids = ARRAY[NEW.recipient_id]
  ) THEN
    RAISE EXCEPTION 'Approval notification scope mismatch' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER approval_recipient_scope BEFORE INSERT OR UPDATE ON approval_recipient_notifications
  FOR EACH ROW EXECUTE FUNCTION approval_recipient_scope_check();
