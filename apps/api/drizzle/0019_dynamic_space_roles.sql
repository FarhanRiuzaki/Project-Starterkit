ALTER TABLE "roles" ADD COLUMN "key" text;
UPDATE "roles" SET "key" = "id"::text;

-- Position 22 follows the original app catalog on a fresh install. On an upgrade, retain every existing
-- position, including custom permissions that were placed after the original app catalog.
INSERT INTO "permissions" ("name", "position")
SELECT 'member.manage', greatest(22, coalesce(max("position"), -1) + 1) FROM "permissions"
ON CONFLICT ("name") DO NOTHING;

DO $$
DECLARE
  preset record;
  label text;
  suffix integer;
  unknown_key text;
BEGIN
  FOR preset IN SELECT * FROM (VALUES
    ('space_admin', 'Space admin'),
    ('maker', 'Space maker'),
    ('checker', 'Space checker'),
    ('viewer', 'Space viewer')
  ) AS presets(role_key, base_label)
  LOOP
    label := preset.base_label;
    suffix := 2;
    WHILE EXISTS (SELECT 1 FROM "roles" WHERE lower("name") = lower(label)) LOOP
      label := left(preset.base_label, 40 - length(format(' (%s)', suffix))) || format(' (%s)', suffix);
      suffix := suffix + 1;
    END LOOP;
    INSERT INTO "roles" ("id", "key", "name") VALUES (gen_random_uuid(), preset.role_key, label);
  END LOOP;

  SELECT m."role" INTO unknown_key FROM "space_members" m
  WHERE NOT EXISTS (SELECT 1 FROM "roles" r WHERE r."key" = m."role")
  ORDER BY m."role" LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Unknown space membership role key "%". Repair the membership reference before retrying.', unknown_key;
  END IF;
END
$$;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT "role_id", 'member.manage' FROM "role_permissions" WHERE "permission" = 'space.manage'
UNION ALL
SELECT "id", 'member.manage' FROM "roles" WHERE "key" = 'space_admin'
ON CONFLICT DO NOTHING;

ALTER TABLE "roles" ALTER COLUMN "key" SET NOT NULL;
ALTER TABLE "roles" ADD CONSTRAINT "roles_key_key" UNIQUE("key");
ALTER TABLE "roles" ADD CONSTRAINT "roles_key_check" CHECK ("roles"."key" ~ '^[a-z0-9_-]{2,40}$');
ALTER TABLE "space_members" ADD CONSTRAINT "space_members_role_fkey" FOREIGN KEY ("role") REFERENCES "roles"("key") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "space_members" DROP CONSTRAINT IF EXISTS "space_members_role_check";
CREATE INDEX "space_members_role" ON "space_members" USING btree ("role");

CREATE FUNCTION keep_role_key() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE check_violation USING MESSAGE = 'role keys are immutable';
END
$$;
CREATE TRIGGER roles_keep_key BEFORE UPDATE OF "key" ON "roles"
FOR EACH ROW WHEN (OLD."key" IS DISTINCT FROM NEW."key") EXECUTE FUNCTION keep_role_key();
