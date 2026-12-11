// `bun src/db/seed/cli.ts system | demo | reset | local` (root scripts db:seed, db:seed:demo, db:reset, db:seed:local). Logs steps, never a value.
// Needs only MIGRATION_DATABASE_URL/DATABASE_URL (and SEED_SUPERADMIN_*), not the server's secrets: kernel/db.ts reads
// just the pool keys when it loads (`loadDbConfig`).
import { drizzle } from "drizzle-orm/bun-sql";
import { client } from "../../kernel/db";
import { closeJobs } from "../../kernel/jobs";
import { log } from "../../kernel/log";
import { migrateJobs, migrationSql, resetSchema } from "../migrate";
import { seedApprovalDemo } from "./approvals";
import { seedDemo } from "./demo";
import { seedLocal } from "./local";
import { seedDemoRoster } from "./reports";
import { seedSystem } from "./system";

const cmd = process.argv[2];
if (cmd !== "system" && cmd !== "demo" && cmd !== "reset" && cmd !== "local") throw new Error("Usage: bun src/db/seed/cli.ts system | demo | reset | local");
if (cmd === "reset" && process.env.NODE_ENV === "production") throw new Error("db:reset is refused when NODE_ENV=production.");

const raw = migrationSql();
const db = drizzle({ client: raw });
try {
  if (cmd === "reset") {
    await resetSchema(raw);
    await migrateJobs(); // pg-boss's schema too, as db:migrate does
    log.info("schema dropped and migrated");
  }
  if (cmd !== "demo") {
    await seedSystem(db, process.env);
    log.info("system seed done");
  }
  if (cmd === "local") {
    await seedLocal(db, process.env);
    log.info("local seed done (space Demo)");
  }
  if (cmd === "demo" || cmd === "reset") {
    await seedDemo(db);
    await seedDemoRoster(db);
    await seedApprovalDemo(); // through the services, on the app pool (kernel/db)
    log.info("demo seed done");
  }
} finally {
  await closeJobs();
  await raw.close();
  await client.close();
}
