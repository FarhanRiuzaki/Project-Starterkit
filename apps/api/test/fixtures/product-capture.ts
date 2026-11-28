// Dedicated visual data. No import of this file exists in production or the ordinary demo seed.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import reference from "../../../web/tests/e2e/capture/reference.json" with { type: "json" };

if (process.env.NODE_ENV !== "test" || process.env.E2E_PRODUCT_CAPTURE !== "1"
  || !new URL(process.env.DATABASE_URL!).pathname.endsWith("_capture_e2e")) {
  throw new Error("Product capture seed requires test mode and a dedicated _capture_e2e database.");
}
if (Date.now() !== Date.parse(reference.now)) throw new Error("Load the capture clock before the capture seed.");

const { createDatabase, resetSchema, migrateJobs } = await import("../../src/db/migrate");
await createDatabase(process.env.DATABASE_URL!);
const { client, db } = await import("../../src/kernel/db");
const { seedSystem } = await import("../../src/db/seed/system");
const { roles, userRoles } = await import("../../src/modules/rbac");
const { users } = await import("../../src/modules/users");
const { activity, authLog } = await import("../../src/modules/audit");
const { createSession, hashPassword, sessions } = await import("../../src/modules/auth");
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = (days: number) => new Date(Date.parse(reference.now) - days * 86_400_000);
try {
  await resetSchema(client);
  await migrateJobs();
  await seedSystem(db, {});
  const roleIds = new Map((await db.select().from(roles)).map((r) => [r.name, r.id]));
  const passwordHash = await hashPassword("Password123!");
  const names = ["Super Admin", "Admin User", "Alya Pratama", "Bima Wijaya", "Citra Santoso", "Dewa Lestari",
    "Eka Hidayat", "Farah Kusuma", "Gilang Nugroho", "Hana Saputra", "Indra Rahma", "Juli Utama", "Kirana Pratama",
    "Laksmi Wijaya", "Mira Santoso", "Nanda Lestari", "Oka Hidayat", "Putri Kusuma", "Raka Nugroho", "Sinta Saputra"];
  await db.insert(users).values(names.map((name, i) => ({
    id: id(i + 1), name, passwordHash, username: i === 0 ? "superadmin" : i === 1 ? "admin" : `member${i + 1}`,
    email: i === 0 ? "superadmin@example.com" : i === 1 ? "admin@example.com" : `member${i + 1}@example.com`,
    isActive: i !== 5, lastLoginAt: i === 5 ? null : at(i === 1 ? 8 : i + 1), createdAt: at(30 + i), updatedAt: at(30 + i),
  })));
  await db.insert(userRoles).values(names.map((_, i) => ({ userId: id(i + 1), roleId: roleIds.get(i === 0 ? "Superadmin" : i < 4 ? "Admin" : "Viewer")! })));
  await db.insert(activity).values(Array.from({ length: 8 }, (_, i) => ({
    id: id(100 + i), at: at(i + 1), actorId: id(1), actorName: names[0]!, action: "user.update", targetType: "user",
    targetId: reference.adminId, targetLabel: names[1]!, before: { name: "Admin" }, after: { name: names[1]! },
  })));
  await db.insert(authLog).values(Array.from({ length: 28 }, (_, i) => ({
    id: id(200 + i), at: at(i / 2 + 0.1), userId: id(2), login: "admin@example.com",
    event: i % 3 ? "login_success" : "login_failed", method: "password", ip: "127.0.0.1", device: "Chrome on macOS", location: null,
  })));
  // Session validity uses PostgreSQL now(), deliberately independent of the rendering clock.
  const session = await createSession(db, { userId: id(1), method: "password", client: { ip: "127.0.0.1", ua: "capture" } });
  // Assert the fixture's named detail record before publishing the session.
  if (!(await db.select().from(users).where(eq(users.id, reference.adminId))).length) throw new Error("Missing capture detail user.");
  const scratch = path.resolve(".superpowers/scratch", process.env.E2E_SCRATCH ?? "e2e");
  mkdirSync(scratch, { recursive: true });
  // Record the genuinely unpinned database clock and rows written with SQL defaults, without session credentials.
  const [ambient] = await db.execute<{ databaseNow: string }>(sql`select now()::text as "databaseNow"`);
  const [role] = await db.select({ createdAt: roles.createdAt }).from(roles).limit(1);
  const [live] = await db.select({ createdAt: sessions.createdAt, expiresAt: sessions.expiresAt }).from(sessions).where(eq(sessions.id, session.id));
  writeFileSync(path.join(scratch, "capture-clock.json"), JSON.stringify({
    reference: reference.now, databaseNow: ambient!.databaseNow, roleCreatedAt: role!.createdAt, session: live,
  }, null, 2));
  writeFileSync(path.join(scratch, "capture-session.json"), JSON.stringify({ token: session.token }), { mode: 0o600 });
  console.info(`Product capture seed: ${names.length} users at ${reference.now}; real session expiry clock.`);
} finally {
  await client.close();
}
